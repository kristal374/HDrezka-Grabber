import type { CurrentEpisode, SeasonsWithEpisodesList } from '@/lib/types';
import { createAction, createReducer } from '@reduxjs/toolkit';
import equal from 'fast-deep-equal/es6';
import { AppState } from './store';

export const setDefaultSeasonsAction = createAction<{
  seasons: SeasonsWithEpisodesList | null;
  defaultSeason: string;
  defaultEpisode: string;
}>('serial/setDefaultSeasons');

export const setSeasonsAction = createAction<{
  seasons: SeasonsWithEpisodesList | null;
}>('serial/setSeasons');

export const setRangeAction = createAction<{
  range: SeasonsWithEpisodesList | null;
}>('serial/setRange');

export const setSeasonFromAction = createAction<{
  value: string;
}>('serial/setSeasonFrom');

export const setEpisodeFromAction = createAction<{
  value: string;
}>('serial/setEpisodeFrom');

export const setSeasonToAction = createAction<{
  value: string;
}>('serial/setSeasonTo');

export const setEpisodeToAction = createAction<{
  value: string;
}>('serial/setEpisodeTo');

export function findStartEpisode(
  seasons: SeasonsWithEpisodesList,
  seasonID: string,
  episodeID: string,
): CurrentEpisode {
  // Ищет желаемый эпизод в списке, если его нет - возвращает ближайшую замену
  const targetSeason = seasonID in seasons ? seasonID : Object.keys(seasons)[0];
  const episodes = seasons[targetSeason].episodes;
  const isAvailable =
    targetSeason === seasonID && episodes.some((e) => e.id === episodeID);
  return {
    seasonID: targetSeason,
    episodeID: isAvailable ? episodeID : episodes[0].id,
  };
}

const initialSerial: {
  seasons: SeasonsWithEpisodesList | null;
  range: SeasonsWithEpisodesList | null;
  seasonFrom: string;
  episodeFrom: string;
  seasonTo: string;
  episodeTo: string;
} = {
  seasons: null,
  range: null,
  seasonFrom: '',
  episodeFrom: '',
  seasonTo: '-2',
  episodeTo: '',
};

export const serialReducer = createReducer(initialSerial, (builder) => {
  builder.addCase(setDefaultSeasonsAction, (state, action) => {
    logger.debug('Set default season:', action.payload.seasons);
    state.seasons = action.payload.seasons;
    state.seasonFrom = action.payload.defaultSeason;
    state.episodeFrom = action.payload.defaultEpisode;
  });
  builder.addCase(setSeasonsAction, (state, action) => {
    const seasonsList = action.payload.seasons;
    logger.debug('Set new seasons:', seasonsList);
    if (seasonsList !== null) {
      // Сохраняем выбранный диапазон, если он доступен в новом списке
      const { seasonID, episodeID } = findStartEpisode(
        seasonsList,
        state.seasonFrom,
        state.episodeFrom,
      );
      state.seasonFrom = seasonID;
      state.episodeFrom = episodeID;

      if (Number(state.seasonTo) >= 0) {
        if (
          !(state.seasonTo in seasonsList) ||
          Number(state.seasonTo) < Number(seasonID)
        ) {
          state.seasonTo = seasonID;
          state.episodeTo = '';
        }
        const episodes = seasonsList[state.seasonTo].episodes;
        const isAvailable = episodes.some((e) => e.id === state.episodeTo);
        const isBeforeStart =
          state.seasonTo === seasonID &&
          Number(state.episodeTo) < Number(episodeID);
        if (!isAvailable || isBeforeStart) {
          state.episodeTo = episodes.at(-1)!.id;
        }
      }
    }
    state.seasons = seasonsList;
  });
  builder.addCase(setRangeAction, (state, action) => {
    if (equal(state.range, action.payload.range)) return;

    logger.debug('Set new Range:', action.payload.range);
    state.range = action.payload.range;
  });
  builder.addCase(setSeasonFromAction, (state, action) => {
    logger.debug('Set new seasonFrom:', action.payload.value);
    state.seasonFrom = action.payload.value;
    state.episodeFrom = state.seasons![action.payload.value].episodes[0].id;
    if (
      !(Number(state.seasonTo) < 0) &&
      Number(state.seasonTo) < Number(action.payload.value)
    ) {
      state.seasonTo = action.payload.value;
      state.episodeTo = state.seasons![action.payload.value].episodes[0].id;
    }
  });
  builder.addCase(setEpisodeFromAction, (state, action) => {
    logger.debug('Set new episodeFrom:', action.payload.value);
    state.episodeFrom = action.payload.value;
    if (
      state.seasonTo === state.seasonFrom &&
      Number(state.episodeTo) < Number(action.payload.value)
    )
      state.episodeTo = action.payload.value;
  });
  builder.addCase(setSeasonToAction, (state, action) => {
    logger.debug('Set new seasonTo:', action.payload.value);
    state.seasonTo = action.payload.value;
    state.episodeTo =
      Number(action.payload.value) < 0
        ? ''
        : action.payload.value === state.seasonFrom
          ? state.episodeFrom
          : state.seasons![action.payload.value].episodes[0].id;
  });
  builder.addCase(setEpisodeToAction, (state, action) => {
    logger.debug('Set new episodeTo:', action.payload.value);
    state.episodeTo = action.payload.value;
  });
});

export const selectSeasons = (state: AppState) => state.serialReducer.seasons;
export const selectRange = (state: AppState) => state.serialReducer.range;
export const selectSeasonFrom = (state: AppState) =>
  state.serialReducer.seasonFrom;
export const selectEpisodeFrom = (state: AppState) =>
  state.serialReducer.episodeFrom;
export const selectSeasonTo = (state: AppState) => state.serialReducer.seasonTo;
export const selectEpisodeTo = (state: AppState) =>
  state.serialReducer.episodeTo;
