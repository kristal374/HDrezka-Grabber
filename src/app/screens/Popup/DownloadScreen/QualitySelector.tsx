import { selectMovieInfo } from '@/app/screens/Popup/DownloadScreen/store/DownloadScreen.slice';
import { AnimatedLoaderIcon } from '@/components/icons/AnimatedLoaderIcon';
import { LockIcon } from '@/components/icons/LockIcon';
import { PremiumIcon } from '@/components/icons/PremiumIcon';
import { Combobox } from '@/components/ui/Combobox';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/Tooltip';
import { isMp4Url, sortQualityItem } from '@/lib/link-processing';
import {
  EventType,
  Message,
  QualityItem,
  RequestUrlSize,
  URLItem,
  URLsContainer,
} from '@/lib/types';
import { cn, formatBytes } from '@/lib/utils';
import { TvMinimalPlayIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Runtime } from 'webextension-polyfill';
import {
  addQualityInfoAction,
  deleteQualityInfoAction,
  selectCurrentQuality,
  selectQualitiesList,
  selectQualityInfo,
  setCurrentQualityAction,
} from './store/QualitySelector.slice';
import { useAppDispatch, useAppSelector } from './store/store';
import { selectCurrentVoiceOver } from './store/VoiceOverSelector.slice';

// Без премиума сервер вместо видео отдаёт короткий ролик-заглушку (около 8 МБ)
const PREMIUM_STUB_MAX_SIZE = 10 * 1024 * 1024;

export function QualitySelector() {
  const dispatch = useAppDispatch();
  const movieInfo = useAppSelector(selectMovieInfo)!;

  const quality = useAppSelector(selectCurrentQuality);
  const qualitiesList = useAppSelector(selectQualitiesList);
  const qualitiesInfo = useAppSelector(selectQualityInfo);
  const currentVoiceOver = useAppSelector(selectCurrentVoiceOver);

  const [listOpenCount, setListOpenCount] = useState(0);

  const getTargetQualityInfo = (qualityItem: QualityItem) => {
    return dispatch((_dispatch, getState) => {
      const currentQualitiesInfo = selectQualityInfo(getState());
      return currentQualitiesInfo?.[qualityItem];
    });
  };

  const updateQualityInfo = (qualityItem: QualityItem, urlItem: URLItem) => {
    dispatch((dispatch, getState) => {
      const currentQualitiesInfo = selectQualityInfo(getState());

      const updates = Object.fromEntries(
        Object.entries(urlItem).filter(([, v]) => v !== undefined),
      );
      const qualityInfo: URLsContainer = {
        [qualityItem]: { ...currentQualitiesInfo?.[qualityItem], ...updates },
      };
      dispatch(addQualityInfoAction({ qualityInfo }));
    });
  };

  useEffect(() => {
    const needToUpdate = settings.displayQualitySize || settings.getRealQuality;
    if (!qualitiesList || !needToUpdate) return;

    let ignore = false;
    // Чтобы не перегружать видеосервер, сразу запрашиваем данные только для
    // выбранного качества, а для остальных - когда пользователь откроет список.
    // Каждое открытие списка повторяет запросы, на которые сервер не ответил
    const entries = Object.entries(qualitiesList)
      .filter(([key]) => key === quality || listOpenCount > 0)
      .sort(([a], [b]) => Number(b === quality) - Number(a === quality));
    entries.forEach(([key, value]) => {
      const qualityItem = key as QualityItem;
      const qualityInfo = getTargetQualityInfo(qualityItem);

      const needFileSize =
        !qualityInfo?.fileSize && settings.displayQualitySize;
      const needResolution =
        (!qualityInfo?.fileSize || qualityInfo.videoResolution === undefined) &&
        settings.getRealQuality;

      if (!needFileSize && !needResolution) return;

      dispatch(deleteQualityInfoAction({ quality: qualityItem }));
      browser.runtime
        .sendMessage<Message<RequestUrlSize>>({
          type: 'getFileSize',
          message: {
            urlsList: value.urlsArr.filter(isMp4Url),
            siteUrl: movieInfo.url,
            cacheDisabled: needFileSize !== needResolution,
          },
        })
        .then((response) => {
          const urlItem = response as URLItem;
          if (ignore) return;
          updateQualityInfo(
            qualityItem,
            !urlItem.fileSize && qualityInfo ? qualityInfo : urlItem,
          );
        });
    });

    return () => {
      ignore = true;
    };
  }, [qualitiesList, quality, listOpenCount]);

  useEffect(() => {
    if (!qualitiesList) return;

    const handleMessage = (
      message: unknown,
      _sender: Runtime.MessageSender,
      _sendResponse: (message: unknown) => void,
    ) => {
      const data = message as Message<URLItem>;

      if (data.type !== 'newFileSize' && data.type !== 'newVideoResolution')
        return false;

      for (const [quality, details] of Object.entries(qualitiesList)) {
        if (!details.urlsArr.includes(data.message.url)) continue;
        updateQualityInfo(quality as QualityItem, data.message);
      }
      return true;
    };

    return eventBus.mountHandler(
      EventType.NewMessageReceived,
      browser.runtime.onMessage,
      handleMessage,
    );
  }, [qualitiesList]);

  if (!qualitiesList) return null;
  logger.info('New render QualitySelector component.');

  return (
    <div className='flex items-center gap-2.5'>
      <label htmlFor='qualities' className='ml-auto text-sm select-none'>
        {browser.i18n.getMessage('popup_quality')}
      </label>
      <Combobox
        id='qualities'
        onOpenChange={(isOpen) => {
          if (isOpen) setListOpenCount((count) => count + 1);
        }}
        width='14.4rem'
        value={quality || Object.keys(qualitiesList).at(-1)}
        onValueChange={(v) =>
          dispatch(setCurrentQualityAction({ quality: v as QualityItem }))
        }
        data={Object.keys(sortQualityItem(qualitiesList)).map((q) => ({
          value: q,
          label: q,
          labelComponent({ children, isRenderingInPreview }) {
            const targetQuality = children as QualityItem;
            const qualityInfo = qualitiesInfo?.[targetQuality];
            const videoResolution = qualityInfo?.videoResolution;
            const realResolution = `${Math.round((Number(videoResolution?.width) / 16) * 9)}p`;
            const isDifferentQuality = targetQuality !== realResolution;
            const isPremContent =
              currentVoiceOver?.prem_content === true ||
              qualitiesList[targetQuality]?.isPremContent === true;
            const isLockedContent =
              isPremContent &&
              !!qualityInfo?.fileSize &&
              qualityInfo.fileSize < PREMIUM_STUB_MAX_SIZE;
            const realResolutionPill = isDifferentQuality ? (
              <span
                className={cn(
                  'bg-input-active in-data-selected:bg-input relative inline-flex items-center gap-1',
                  'overflow-clip rounded-md px-1.25 transition-opacity',
                  isRenderingInPreview && !videoResolution && 'opacity-0',
                )}
              >
                {isRenderingInPreview && (
                  <TvMinimalPlayIcon className='size-4' />
                )}
                <span
                  className={cn(
                    'transition-opacity',
                    videoResolution === undefined && 'opacity-0',
                  )}
                >
                  {videoResolution === undefined
                    ? targetQuality.split(' ')[0]
                    : videoResolution === null
                      ? '???'
                      : realResolution}
                </span>
                {videoResolution === undefined && (
                  <div
                    className='animate-shimmer absolute inset-0 bg-linear-to-r from-transparent via-white/45 to-transparent bg-no-repeat'
                    style={{ backgroundSize: '1rem' }}
                  />
                )}
              </span>
            ) : null;
            return (
              <div className='flex grow items-center gap-2'>
                {targetQuality}
                {isPremContent && <PremiumIcon className='size-4' />}
                {settings.getRealQuality &&
                  !isLockedContent &&
                  realResolutionPill && (
                    <Tooltip>
                      <TooltipTrigger>{realResolutionPill}</TooltipTrigger>
                      {!!videoResolution && (
                        <TooltipContent
                          align='center'
                          side='top'
                          className='flex w-58 items-center justify-between gap-1.5'
                        >
                          <p className='text-sm text-balance'>
                            {browser.i18n.getMessage('popup_realResolution')}
                          </p>
                          <span className='bg-input-active w-fit shrink-0 rounded-sm px-1.25 pb-0.25 text-sm font-medium'>
                            {videoResolution.width} x {videoResolution.height}
                          </span>
                        </TooltipContent>
                      )}
                    </Tooltip>
                  )}
                {settings.displayQualitySize && !isLockedContent ? (
                  <span className='ml-auto'>
                    {qualityInfo ? (
                      formatBytes(qualityInfo?.fileSize)
                    ) : (
                      <AnimatedLoaderIcon className='size-4' />
                    )}
                  </span>
                ) : undefined}
                {isLockedContent && (
                  <Tooltip>
                    <TooltipTrigger>
                      <LockIcon className='ml-auto size-4' />
                    </TooltipTrigger>
                    <TooltipContent align='center' side='top' className='w-58'>
                      <p className='text-sm text-balance'>
                        {browser.i18n.getMessage('popup_premiumContentOnly')}
                      </p>
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            );
          },
        }))}
      />
    </div>
  );
}
