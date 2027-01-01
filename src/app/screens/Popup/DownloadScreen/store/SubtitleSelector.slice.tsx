import { decodeSubtitleURL, getTargetSubtitle } from '@/lib/link-processing';
import type { Subtitle, SubtitleInfo } from '@/lib/types';
import { createAction, createReducer } from '@reduxjs/toolkit';
import { AppState } from './store';

export const setSubtitleListAction = createAction<{
  subtitlesInfo: SubtitleInfo | null;
}>('subtitle/setSubtitleList');

export const setCurrentSubtitleAction = createAction<{
  subtitle: Subtitle | null;
}>('subtitle/setCurrentSubtitle');

export const setDownloadSubtitleAction = createAction<{
  downloadSubtitle: boolean;
}>('subtitle/setDownloadSubtitle');

export const setDownloadOnlySubtitleAction = createAction<{
  downloadOnlySubtitle: boolean;
}>('subtitle/setDownloadOnlySubtitle');

const initialSubtitle: {
  downloadSubtitle: boolean;
  downloadOnlySubtitle: boolean;
  subtitleList: Subtitle[] | null;
  subtitle: Subtitle | null;
} = {
  downloadSubtitle: false,
  downloadOnlySubtitle: false,
  subtitleList: null,
  subtitle: null,
};

export const subtitleReducer = createReducer(initialSubtitle, (builder) => {
  builder.addCase(setSubtitleListAction, (state, action) => {
    const subtitleArray = decodeSubtitleURL(action.payload.subtitlesInfo);
    logger.debug('Set subtitleList:', subtitleArray);
    if (subtitleArray === null) {
      state.subtitle = null;
      state.downloadSubtitle = false;
    } else {
      // Сохраняем выбранный пользователем язык, если он всё ещё доступен
      const targetSubtitleItem =
        (state.subtitle &&
          getTargetSubtitle(subtitleArray, state.subtitle.code)) ??
        getTargetSubtitle(
          subtitleArray,
          action.payload.subtitlesInfo!.subtitle_def as string,
        ) ??
        subtitleArray[0];
      logger.debug('Set new subtitle:', targetSubtitleItem);
      state.subtitle = targetSubtitleItem;
    }
    state.subtitleList = subtitleArray;
  });
  builder.addCase(setCurrentSubtitleAction, (state, action) => {
    logger.debug('Set new subtitle:', action.payload.subtitle);
    state.subtitle = action.payload.subtitle;
  });
  builder.addCase(setDownloadSubtitleAction, (state, action) => {
    logger.debug('Update downloadSubtitle:', action.payload.downloadSubtitle);
    state.downloadSubtitle = action.payload.downloadSubtitle;
  });
  builder.addCase(setDownloadOnlySubtitleAction, (state, action) => {
    logger.debug(
      'Update downloadOnlySubtitle:',
      action.payload.downloadOnlySubtitle,
    );
    state.downloadOnlySubtitle = action.payload.downloadOnlySubtitle;
  });
});

export const selectSubtitleList = (state: AppState) =>
  state.subtitleReducer.subtitleList;
export const selectCurrentSubtitle = (state: AppState) =>
  state.subtitleReducer.subtitle;
export const selectDownloadSubtitle = (state: AppState) =>
  state.subtitleReducer.downloadSubtitle;
export const selectDownloadOnlySubtitle = (state: AppState) =>
  state.subtitleReducer.downloadOnlySubtitle;
