import { isMp4Url } from '@/lib/link-processing';
import { Logger } from '@/lib/logger';
import {
  Message,
  QualitiesList,
  QualityItem,
  RequestUrlSize,
  URLItem,
  URLsContainer,
} from '@/lib/types';
import { getFromCache, setInCache } from '@/service-worker/network-layer/cache';
import {
  abortFetch,
  makeModifyFetch,
} from '@/service-worker/network-layer/modify-fetch';
import { RequestLimiter } from '@/service-worker/network-layer/request-limiter';
import {
  probeVideoFile,
  stopVideoReader,
} from '@/service-worker/network-layer/video-file-helpers';

// Видеосервер может подолгу не отвечать на новые подключения, особенно если
// их много (например через VPN). Поэтому не открываем много подключений сразу
// и даём каждому достаточно времени, прежде чем повторить запрос
const PROBE_MAX_PARALLEL = 2;
const PROBE_MAX_ATTEMPTS = 3;
const PROBE_TIME_LIMIT = 12_000;

const probeLimiter = new RequestLimiter(PROBE_MAX_PARALLEL);

const dedupeUrlMap = new Map<string, Promise<URLItem>>();

export async function getQualityFileSizes({
  urlsContainer,
  siteUrl,
  cacheDisabled,
  logger = globalThis.logger,
}: {
  urlsContainer: QualitiesList | null;
  siteUrl: string;
  cacheDisabled: boolean;
  logger?: Logger;
}): Promise<URLsContainer | null> {
  logger.info('Attempt to get quality sizes.');

  if (!urlsContainer) {
    logger.warning('No qualities list was provided.');
    return null;
  }

  const urlsSizes: (readonly [QualityItem, URLItem])[] = await Promise.all(
    Object.entries(urlsContainer).map(async ([key, urlsList]) => {
      const request: RequestUrlSize = {
        urlsList: urlsList.urlsArr.filter(isMp4Url),
        siteUrl,
        onlySize: true,
        cacheDisabled,
      };
      const size = await getOriginalUrlItem({ request, logger });
      return [key as QualityItem, size] as const;
    }),
  );
  return Object.fromEntries(urlsSizes);
}

export async function getOriginalUrlItem({
  request,
  logger = globalThis.logger,
}: {
  request: RequestUrlSize;
  logger?: Logger;
}) {
  logger.info('Fetching URL sizes.');

  if (!request.cacheDisabled) {
    // Проверяем есть ли хоть один из искомых URL в кэше, у которого размер > 0
    const allItemFromCache = await Promise.all(
      request.urlsList.map(
        async (url) => await getFromCache<URLItem>({ url, logger }),
      ),
    );

    const cleanCache = allItemFromCache.filter((c) => c?.fileSize) as URLItem[];

    if (cleanCache.length) {
      logger.debug('Cached data found. Returning it.');
      return cleanCache[0];
    }
  }

  logger.debug('No cached data found. Fetching from server.');
  const promises = request.urlsList.map(async (item) => {
    return await fetchVideoInfoOrWaitFor({
      videoUrl: item,
      sourceUrl: request.siteUrl,
      onlySize: request.onlySize,
      logger,
    });
  });

  return await Promise.any(promises)
    .then((result) => {
      request.urlsList.forEach((item) => {
        stopVideoReader({ url: item, logger });
        abortFetch({ input: item, logger });
      });
      return result;
    })
    .catch(() => {
      return {
        url: request.urlsList[0],
        fileSize: 0,
        videoResolution: null,
      };
    });
}

function isConnectionError(error: unknown) {
  // Сетевой сбой или истёкшее время ожидания, но не отмена и не ответ с ошибкой
  return error instanceof TypeError || String(error).includes('Timeout.');
}

async function fetchVideoInfoOrWaitFor({
  videoUrl,
  sourceUrl,
  onlySize,
  logger = globalThis.logger,
}: {
  videoUrl: string;
  sourceUrl: string;
  onlySize?: boolean;
  logger?: Logger;
}) {
  const existing = dedupeUrlMap.get(videoUrl);
  if (existing) return existing;

  const [getFinallyUrl, modifiedFetch] = makeModifyFetch({
    sourceUrl,
    timeLimit: PROBE_TIME_LIMIT,
    logger,
  });

  const onSizeReceived = (fileSize: number) => {
    browser.runtime
      .sendMessage<Message<URLItem>>({
        type: 'newFileSize',
        message: { url: videoUrl, fileSize },
      })
      .catch(() => {});
  };

  const onResolutionReceived = (
    videoResolution: { width: number; height: number } | null,
  ) => {
    browser.runtime
      .sendMessage<Message<URLItem>>({
        type: 'newVideoResolution',
        message: { url: videoUrl, videoResolution },
      })
      .catch(() => {});
  };

  const probeWithRetries = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await probeVideoFile({
          videoUrl,
          fetchFn: modifiedFetch,
          onlySize,
          onSizeReceived,
          onResolutionReceived: onlySize ? undefined : onResolutionReceived,
          logger,
        });
      } catch (error) {
        if (attempt >= PROBE_MAX_ATTEMPTS || !isConnectionError(error)) {
          throw error;
        }
        logger.warning(`Probe attempt ${attempt} failed. Trying again.`);
      }
    }
  };

  // Запросы для самих загрузок (onlySize) важнее, чем данные для попапа
  const promise = probeLimiter
    .run(probeWithRetries, onlySize ? 1 : 0)
    .then((result) => {
      const urlItem: URLItem = { url: getFinallyUrl(), ...result };
      if (urlItem.fileSize) {
        setInCache({ data: urlItem, url: videoUrl, logger }).then();
      }
      return urlItem;
    })
    .finally(() => dedupeUrlMap.delete(videoUrl));

  dedupeUrlMap.set(videoUrl, promise);
  return promise;
}
