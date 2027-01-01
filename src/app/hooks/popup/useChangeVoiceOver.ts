import {
  selectMovieInfo,
  selectUseCloudflareBypass,
  setCurrentEpisodeAction,
} from '@/app/screens/Popup/DownloadScreen/store/DownloadScreen.slice';
import {
  findStartEpisode,
  selectEpisodeFrom,
  selectSeasonFrom,
  setSeasonsAction,
} from '@/app/screens/Popup/DownloadScreen/store/EpisodeRangeSelector.slice';
import { setQualitiesListAction } from '@/app/screens/Popup/DownloadScreen/store/QualitySelector.slice';
import {
  useAppDispatch,
  useAppSelector,
} from '@/app/screens/Popup/DownloadScreen/store/store';
import { setSubtitleListAction } from '@/app/screens/Popup/DownloadScreen/store/SubtitleSelector.slice';
import {
  selectCurrentVoiceOver,
  setVoiceOverAction,
} from '@/app/screens/Popup/DownloadScreen/store/VoiceOverSelector.slice';
import { PopupInitialDataContext } from '@/html/popup';
import type {
  ActualVideoData,
  CurrentEpisode,
  DataForUpdate,
  Message,
  QueryData,
} from '@/lib/types';
import equal from 'fast-deep-equal/es6';
import { useContext, useEffect, useState } from 'react';

export function useChangeVoiceOver() {
  const dispatch = useAppDispatch();
  const { pageType, tabId } = useContext(PopupInitialDataContext)!;

  const movieInfo = useAppSelector(selectMovieInfo);
  const useCloudflareBypass = useAppSelector(selectUseCloudflareBypass);
  const voiceOver = useAppSelector(selectCurrentVoiceOver);
  const [previousVoiceOver, setPreviousVoiceOver] = useState(voiceOver);

  const getSelectedEpisode = () =>
    dispatch((_dispatch, getState) => ({
      seasonID: selectSeasonFrom(getState()),
      episodeID: selectEpisodeFrom(getState()),
    }));

  const updateVoiceOver = async (): Promise<
    ActualVideoData & { currentEpisode?: CurrentEpisode }
  > => {
    if (!movieInfo || !voiceOver) {
      throw new Error('Absent movieInfo or voiceOver.');
    }

    const request = async (movieData: QueryData) =>
      (await browser.runtime.sendMessage<Message<DataForUpdate>>({
        type: 'updateVideoInfo',
        message: {
          tabId: tabId!,
          useCloudflareBypass,
          siteURL: movieInfo.url,
          movieData,
        },
      })) as ActualVideoData;

    const fields = {
      id: movieInfo.data.id,
      translator_id: voiceOver.id,
      favs: movieInfo.data.favs,
    };

    if (pageType !== 'SERIAL') {
      return await request({
        ...fields,
        is_camrip: voiceOver.is_camrip!,
        is_ads: voiceOver.is_ads!,
        is_director: voiceOver.is_director!,
        action: 'get_movie',
      });
    }

    const response = await request({ ...fields, action: 'get_episodes' });
    if (!response.seasons) return response;

    // Вместе со списком серий сервер присылает данные самой первой серии,
    // поэтому данные для выбранной серии необходимо запросить отдельно
    const selected = getSelectedEpisode();
    const currentEpisode = findStartEpisode(
      response.seasons,
      selected.seasonID,
      selected.episodeID,
    );
    const { subtitle, streams } = await request({
      ...fields,
      season: currentEpisode.seasonID,
      episode: currentEpisode.episodeID,
      action: 'get_stream',
    });
    return { ...response, subtitle, streams, currentEpisode };
  };

  useEffect(() => {
    // При обновлении озвучки мы должны обновить список эпизодов (если есть),
    // сохранив при этом выбранный сезон и эпизод, если они доступны. Вследствие чего
    // должен измениться range, где мы для первого эпизода должны получить
    // список доступных качеств и субтитров. Но при этом все данные уже придут
    // актуальными с сервера и мы не должны обновлять данные эпизода.

    logger.info('Attempt to update voice over.');

    if (!voiceOver || equal(voiceOver, previousVoiceOver)) return;
    logger.debug('Voice over:', voiceOver);

    if (!previousVoiceOver) {
      setPreviousVoiceOver(voiceOver);
      return;
    }

    logger.info('Start update voice over.');
    let ignore = false;
    updateVoiceOver()
      .then((response) => {
        if (ignore) return;
        logger.debug('Set new popup data:', response);

        dispatch(setSubtitleListAction({ subtitlesInfo: response.subtitle }));
        dispatch(setQualitiesListAction({ stream: response.streams }));

        if (response.seasons) {
          dispatch(setSeasonsAction({ seasons: response.seasons }));
          dispatch(
            setCurrentEpisodeAction({
              currentEpisode: response.currentEpisode ?? null,
            }),
          );
        }
        setPreviousVoiceOver(voiceOver);
      })
      .catch((error) => {
        if (ignore) return;
        logger.error('Error update voice over:', error);

        dispatch(setVoiceOverAction({ voiceOver: previousVoiceOver }));
        messageBroker.sendMessage(movieInfo!.data.id, {
          stackable: true,
          message: browser.i18n.getMessage('popup_error_update_voiceover'),
          type: 'error',
        });
      });
    return () => {
      ignore = true;
    };
  }, [voiceOver]);
}
