import {
  selectMovieInfo,
  setMovieInfoAction,
  setUseCloudflareBypassAction,
} from '@/app/screens/Popup/DownloadScreen/store/DownloadScreen.slice';
import {
  selectEpisodeFrom,
  selectSeasonFrom,
  setDefaultSeasonsAction,
  setSeasonsAction,
} from '@/app/screens/Popup/DownloadScreen/store/EpisodeRangeSelector.slice';
import {
  setCurrentQualityAction,
  setQualitiesListAction,
} from '@/app/screens/Popup/DownloadScreen/store/QualitySelector.slice';
import {
  useAppDispatch,
  useAppStore,
} from '@/app/screens/Popup/DownloadScreen/store/store';
import { setSubtitleListAction } from '@/app/screens/Popup/DownloadScreen/store/SubtitleSelector.slice';
import {
  selectCurrentVoiceOver,
  setVoiceOverAction,
  setVoiceOverListAction,
} from '@/app/screens/Popup/DownloadScreen/store/VoiceOverSelector.slice';
import { getMovieInfo } from '@/extraction-scripts/extractMovieInfo';
import { getSeasons } from '@/extraction-scripts/extractSeasons';
import { getVoiceOverList } from '@/extraction-scripts/extractVoiceOverList';
import { PopupInitialDataContext } from '@/html/popup';
import type {
  ActualVideoData,
  DataForUpdate,
  Fields,
  FilmData,
  FilmsFields,
  Message,
  MovieInfo,
  PageType,
  QueryData,
  SerialData,
  SerialFields,
  VoiceOverInfo,
} from '@/lib/types';
import equal from 'fast-deep-equal/es6';
import { useContext, useEffect } from 'react';

export function useInitData() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const { tabId, pageType } = useContext(PopupInitialDataContext)!;

  useEffect(() => {
    const asyncInit = async () => {
      // TODO: Добавить уведомление для пользователя об отсутствии данных
      const movieInfo = await getMovieInfo(tabId!);
      if (movieInfo === null) return;

      const voiceOverList = await getVoiceOverList(tabId!);
      if (!voiceOverList) return;

      let seasons = await getSeasons(tabId!, pageType);

      const pageVoiceOver = getTargetVoiceOver(
        pageType,
        movieInfo,
        voiceOverList,
      )!;

      // Если состояние попапа было восстановлено и на странице с тех пор ничего
      // не поменялось - сохраняем озвучку и диапазон, выбранные пользователем
      const state = store.getState();
      const savedVoiceOver = selectCurrentVoiceOver(state);
      const keepSelection =
        equal(selectMovieInfo(state)?.data, movieInfo.data) &&
        voiceOverList.some((item) => equal(item, savedVoiceOver));

      const voiceOver = keepSelection ? savedVoiceOver! : pageVoiceOver;
      const defaultSeason =
        (keepSelection && selectSeasonFrom(state)) ||
        (movieInfo.data as SerialData).season;
      const defaultEpisode =
        (keepSelection && selectEpisodeFrom(state)) ||
        (movieInfo.data as SerialData).episode;

      const defaultFields = {
        id: movieInfo.data.id,
        translator_id: voiceOver.id,
        favs: movieInfo.data.favs,
      } satisfies Fields;
      const serialField = {
        season: defaultSeason,
        episode: defaultEpisode,
        action: 'get_stream',
      } satisfies SerialFields;
      const filmsField = {
        is_camrip: voiceOver.is_camrip!,
        is_director: voiceOver.is_director!,
        is_ads: voiceOver.is_ads!,
        action: 'get_movie',
      } satisfies FilmsFields;

      const actualPlayerInfo = await updatePlayerInfo(tabId!, movieInfo.url, {
        ...defaultFields,
        ...(pageType === 'SERIAL' ? serialField : filmsField),
      });

      if (seasons && voiceOver.id !== pageVoiceOver.id) {
        // На странице указан список серий для другой озвучки
        const { seasons: voiceOverSeasons } = await updatePlayerInfo(
          tabId!,
          movieInfo.url,
          { ...defaultFields, action: 'get_episodes' },
        );
        seasons = voiceOverSeasons ?? seasons;
      }

      // Пока мы ждали ответа, пользователь мог успеть изменить свой выбор
      const currentState = store.getState();
      if (
        keepSelection &&
        (!equal(selectCurrentVoiceOver(currentState), voiceOver) ||
          selectSeasonFrom(currentState) !== selectSeasonFrom(state) ||
          selectEpisodeFrom(currentState) !== selectEpisodeFrom(state))
      ) {
        return;
      }

      dispatch(setMovieInfoAction({ movieInfo }));
      dispatch(
        setUseCloudflareBypassAction({
          useCloudflareBypass: actualPlayerInfo.cloudflareProtectedIsUsed,
        }),
      );

      dispatch(
        setSubtitleListAction({ subtitlesInfo: actualPlayerInfo.subtitle }),
      );
      dispatch(setQualitiesListAction({ stream: actualPlayerInfo.streams }));
      if (!keepSelection) {
        dispatch(setCurrentQualityAction({ quality: movieInfo.quality }));
      }

      dispatch(setVoiceOverListAction({ voiceOverList }));
      dispatch(setVoiceOverAction({ voiceOver }));

      if (seasons && keepSelection) {
        dispatch(setSeasonsAction({ seasons }));
      } else if (seasons) {
        dispatch(
          setDefaultSeasonsAction({ seasons, defaultSeason, defaultEpisode }),
        );
      }
    };

    asyncInit();
  }, []);
}

async function updatePlayerInfo(
  tabId: number,
  siteURL: string,
  movieData: QueryData,
) {
  return (await browser.runtime.sendMessage<Message<DataForUpdate>>({
    type: 'updateVideoInfo',
    message: { tabId, useCloudflareBypass: false, siteURL, movieData },
  })) as ActualVideoData;
}

function getTargetVoiceOver(
  pageType: PageType,
  movieInfo: MovieInfo,
  voiceOverList: VoiceOverInfo[],
) {
  return (
    voiceOverList.find((voiceOver) =>
      pageType === 'SERIAL'
        ? voiceOver.id === movieInfo.data.translator_id
        : voiceOver.id === movieInfo.data.translator_id &&
          voiceOver.is_camrip === (movieInfo?.data as FilmData)?.is_camrip &&
          voiceOver.is_director ===
            (movieInfo?.data as FilmData)?.is_director &&
          voiceOver.is_ads === (movieInfo?.data as FilmData)?.is_ads,
    ) || null
  );
}
