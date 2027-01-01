import {
  cleanTitle,
  makePathAndFilename,
  Replacements,
} from '@/lib/filename-maker';
import {
  decodeSubtitleURL,
  decodeVideoURL,
  getQualityWeight,
  isM3u8Url,
  isMp4Url,
  sortQualityItem,
} from '@/lib/link-processing';
import { Logger } from '@/lib/logger';
import {
  ContentType,
  Episode,
  FileItem,
  FileType,
  Initiator,
  LoadConfig,
  LoadItem,
  LoadProtocol,
  LoadStatus,
  type Optional,
  QualitiesList,
  QualityItem,
  QueryData,
  RequestUrlSize,
  ResponseVideoData,
  Season,
  Subtitle,
  SubtitleInfo,
  UrlDetails,
} from '@/lib/types';
import {
  fetchVideoData,
  getOriginalUrlItem,
  getQualityFileSizes,
} from '@/service-worker/network-layer';
import {
  SiteLoader,
  SiteLoaderAsyncParams,
  SiteLoaderInstance,
} from '@/service-worker/site-loader/site-loader-interface';

class HDrezkaLoaderImplementation implements SiteLoaderInstance {
  public readonly downloadItem: LoadItem;
  public readonly loadConfig: LoadConfig;
  public readonly urlDetails: UrlDetails;
  private serverResponse: ResponseVideoData | null = null;
  private qualitiesList: QualitiesList | null = null;
  private subtitlesList: Subtitle[] | null = null;

  constructor({ async_param }: { async_param?: SiteLoaderAsyncParams }) {
    if (typeof async_param === 'undefined') {
      throw new Error('Cannot be called directly');
    }
    this.downloadItem = async_param.downloadItem;
    this.loadConfig = async_param.loadConfig;
    this.urlDetails = async_param.urlDetails;
  }

  static async build(downloadItem: LoadItem): Promise<SiteLoaderInstance> {
    const async_param = await this.asyncConstructor(downloadItem);
    return new HDrezkaLoaderImplementation({ async_param });
  }

  private static async asyncConstructor(
    downloadItem: LoadItem,
  ): Promise<SiteLoaderAsyncParams> {
    const urlDetails = (await indexedDBObject.getFromIndex(
      'urlDetail',
      'movie_id',
      downloadItem.movieId,
    ))!;
    const loadConfig = (await indexedDBObject.getFromIndex(
      'loadConfig',
      'load_item_ids',
      downloadItem.id,
    ))!;

    return {
      downloadItem,
      loadConfig,
      urlDetails,
    };
  }

  getQueryData(): QueryData {
    return this.downloadItem.season === null
      ? {
          id: this.downloadItem.movieId.toString(),
          translator_id: this.loadConfig.voiceOver.id,
          is_camrip: this.loadConfig.voiceOver.is_camrip!,
          is_ads: this.loadConfig.voiceOver.is_ads!,
          is_director: this.loadConfig.voiceOver.is_director!,
          favs: this.loadConfig.favs,
          action: 'get_movie',
        }
      : {
          id: this.downloadItem.movieId.toString(),
          translator_id: this.loadConfig.voiceOver.id,
          season: this.downloadItem.season!.id,
          episode: this.downloadItem.episode!.id,
          favs: this.loadConfig.favs,
          action: 'get_stream',
        };
  }

  async getVideoData({
    useCache = true,
    logger = globalThis.logger,
  }: {
    useCache: boolean;
    logger?: Logger;
  }): Promise<ResponseVideoData | null> {
    logger.info('Attempting to get video data.');

    if (!this.serverResponse) {
      logger.debug('Saved request data was not found. Fetching from server.');

      this.serverResponse = await fetchVideoData({
        tabId: this.loadConfig.tabId,
        useCloudflareBypass: this.loadConfig.useCloudflareBypass,
        siteUrl: this.urlDetails.siteUrl,
        data: this.getQueryData(),
        cacheDisabled: !useCache,
        logger,
      }).catch((error) => {
        logger.error('Server returned a bad response:', error);
        return null;
      });

      if (this.serverResponse) {
        if (!this.serverResponse.success) {
          logger.error('Response success flag is false.');
          return this.serverResponse;
        }

        if (this.serverResponse.url) {
          this.qualitiesList = decodeVideoURL(this.serverResponse.url)!;
          this.downloadItem.availableQualities = Object.keys(
            this.qualitiesList,
          ) as QualityItem[];
        }
        if (this.serverResponse.subtitle) {
          this.subtitlesList = decodeSubtitleURL({
            subtitle: this.serverResponse.subtitle,
            subtitle_def: this.serverResponse.subtitle_def,
            subtitle_lns: this.serverResponse.subtitle_lns,
          } as SubtitleInfo)!;
          this.downloadItem.availableSubtitles = this.subtitlesList.map(
            (subtitle) => subtitle.lang,
          );
        }

        await indexedDBObject.put('loadStorage', this.downloadItem);
      } else {
        logger.error('Server response was not received.');
      }
    }

    return this.serverResponse;
  }

  async getVideoUrl({
    useCache = true,
    canReduceAvailableQuality = true,
    logger = globalThis.logger,
  }: {
    useCache?: boolean;
    canReduceAvailableQuality?: boolean;
    logger?: Logger;
  }): Promise<string | null> {
    logger.info('Attempting to get video link.');

    const videoData = await this.getVideoData({ useCache, logger });
    if (!videoData?.url) {
      logger.warning('No video link was found.');
      return null;
    }

    if (
      this.loadConfig.subtitle &&
      settings.actionOnNoSubtitles === 'skip' &&
      !this.subtitlesList
    ) {
      logger.error('No subtitles were found. Skipping download.');
      return null;
    }

    if (
      this.downloadItem.availableQualities!.includes(this.loadConfig.quality)
    ) {
      const urlsArr = this.qualitiesList![this.loadConfig.quality]!.urlsArr;
      const request: RequestUrlSize = {
        urlsList: urlsArr.filter((url) =>
          this.loadConfig.loadProtocol === LoadProtocol.streaming
            ? isMp4Url(url)
            : isM3u8Url(url),
        ),
        siteUrl: this.urlDetails.siteUrl,
        onlySize: true,
        cacheDisabled: !useCache,
      };
      const urlItem = await getOriginalUrlItem({ request, logger });
      if ((urlItem.fileSize ?? 0) > 0) return urlItem.url;
      logger.warning('"urlItem" is empty - skip.');
      if (!canReduceAvailableQuality) return null;
    }

    if (settings.actionOnNoQuality !== 'reduce_quality') return null;
    const qualitySizes = (await getQualityFileSizes({
      urlsContainer: this.qualitiesList,
      siteUrl: this.urlDetails.siteUrl,
      cacheDisabled: !useCache,
      logger,
    }))!;
    const targetWeight = getQualityWeight(this.loadConfig.quality);
    for (const [qualityItem, urlItem] of Object.entries(
      sortQualityItem(qualitySizes),
    )) {
      const quality = qualityItem as QualityItem;
      if (getQualityWeight(quality) > targetWeight) continue;
      if ((urlItem.fileSize ?? 0) > 0) return urlItem.url;
    }

    logger.warning('No suitable "urlItem" was found:', qualitySizes);
    return null;
  }

  async getSubtitlesUrl({
    useCache = true,
    logger = globalThis.logger,
  }: {
    useCache?: boolean;
    logger?: Logger;
  }): Promise<string | null> {
    logger.info('Attempting to get subtitle link.');

    if (!this.loadConfig.subtitle) {
      logger.warning('No subtitle config was provided.');
      return null;
    }

    const videoData = await this.getVideoData({ useCache, logger });
    if (!videoData?.subtitle) {
      logger.warning('No subtitles link was found.');
      return null;
    }

    for (const subtitle of this.subtitlesList!) {
      if (subtitle.lang === this.loadConfig.subtitle.lang) return subtitle.url;
    }

    logger.warning('No suitable subtitle was found.');
    return null;
  }

  async createAndGetFile({
    logger = globalThis.logger,
  }: {
    logger?: Logger;
  }): Promise<readonly [FileItem | null, FileItem | null]> {
    const time = new Date().getTime();
    let [videoFile, subtitleFile] = [
      this.loadConfig.quality &&
      this.downloadItem.content !== ContentType.subtitle
        ? await this.createFileItem({
            fileType: 'video',
            timestamp: time,
            logger,
          })
        : null,
      this.loadConfig.subtitle &&
      this.downloadItem.content !== ContentType.video
        ? await this.createFileItem({
            fileType: 'subtitle',
            timestamp: time,
            logger,
          })
        : null,
    ];

    return [videoFile, subtitleFile] as const;
  }

  private async createFileItem({
    fileType,
    timestamp,
    logger = globalThis.logger,
  }: {
    fileType: FileType;
    timestamp: number;
    logger?: Logger;
  }) {
    logger.info(`Creating ${fileType} FileItem.`);

    const fileItem = {
      fileType: fileType,
      relatedLoadItemId: this.downloadItem.id,
      dependentFileItemId: null,
      downloadId: null,
      fileName: await this.makeFilename({ fileType, timestamp, logger }),
      url: null,
      saveAs: false,
      retryAttempts: 1, // Первый запрос идёт по умолчанию, поэтому мы его записываем сразу
      status: LoadStatus.DownloadCandidate,
      createdAt: timestamp,
    } as Optional<FileItem, 'id'>;
    fileItem.id = await indexedDBObject.put('fileStorage', fileItem);

    logger.debug('FileItem created:', fileItem);
    return fileItem as FileItem;
  }

  async makeFilename({
    fileType,
    timestamp,
    logger = globalThis.logger,
  }: {
    fileType: FileType;
    timestamp: number;
    logger?: Logger;
  }): Promise<string> {
    logger.debug('Making filename for fileType:', fileType);

    const replacements: Replacements = {
      '%n%': String(
        this.loadConfig.loadItemIds.lastIndexOf(this.downloadItem.id) + 1,
      ),
      '%movie_id%': String(this.downloadItem.movieId),
      '%title%': cleanTitle(this.urlDetails.filmTitle.localized),
      '%orig_title%':
        cleanTitle(this.urlDetails.filmTitle.original) ??
        cleanTitle(this.urlDetails.filmTitle.localized),
      '%translate%': this.loadConfig.voiceOver.title,
      '%translate_id%': this.loadConfig.voiceOver.id,
      '%episode%': this.downloadItem.episode?.title,
      '%episode_id%': this.downloadItem.episode?.id.padStart(2, '0'),
      '%season%': this.downloadItem.season?.title,
      '%season_id%': this.downloadItem.season?.id.padStart(2, '0'),
      '%quality%': this.loadConfig.quality,
      '%subtitle_code%': this.loadConfig.subtitle?.code,
      '%subtitle_lang%': this.loadConfig.subtitle?.lang,
      '%data%': new Date(timestamp).toLocaleString().split(', ')[0],
      '%time%': new Date(timestamp)
        .toLocaleString()
        .split(', ')[1]
        .replaceAll(':', '-'),
    };

    return makePathAndFilename(replacements, fileType).join('');
  }

  static createLoadItem(
    movieId: number,
    contentType: ContentType,
    season?: Season,
    episode?: Episode,
  ): Optional<LoadItem, 'id'> {
    return {
      siteType: 'hdrezka',
      movieId: movieId,
      season: season ?? null,
      episode: episode ?? null,
      content: contentType,
      availableQualities: null,
      availableSubtitles: null,
      status: LoadStatus.DownloadCandidate,
    };
  }

  static createLoadConfig(initiator: Initiator): LoadConfig {
    return {
      tabId: initiator.tabId,
      useCloudflareBypass: initiator.useCloudflareBypass,
      voiceOver: initiator.voice_over,
      quality: initiator.quality,
      subtitle: initiator.subtitle,
      favs: initiator.favs,
      loadItemIds: [],
      loadProtocol: initiator.load_protocol,
      createdAt: parseInt(initiator.timestamp),
    };
  }

  static createUrlDetails(initiator: Initiator): UrlDetails {
    return {
      movieId: parseInt(initiator.movieId),
      siteUrl: initiator.site_url,
      filmTitle: initiator.film_name,
      loadRegistry: [],
    };
  }
}

export const HDrezkaLoader: SiteLoader = HDrezkaLoaderImplementation;
