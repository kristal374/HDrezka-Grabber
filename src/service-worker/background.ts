import '@/lib/global-scope-init';

import { doDatabaseStuff } from '@/lib/idb-storage';
import { getTraceId, LoggerEventType } from '@/lib/logger';
import { getSettings } from '@/lib/storage';
import { EventType } from '@/lib/types';
import {
  alarmHandler,
  errorHandler,
  messageHandler,
  newLogHandler,
  onConnectHandler,
  restoreDBHandler,
  storageChangeHandler,
} from '@/service-worker/handlers';
import { buildDownloadManager } from '@/service-worker/load-manager/constructor';
import type { DownloadManager } from '@/service-worker/load-manager/core';
import { onInstalledHandler } from '@/service-worker/updates';
import type { Downloads } from 'webextension-polyfill';

async function main() {
  let logger = globalThis.logger;
  logger = logger.attachMetadata({ traceId: getTraceId() });

  logger.info('Service worker starts...');

  eventBus.mountHandler(
    LoggerEventType.LogConnect,
    browser.runtime.onConnect,
    onConnectHandler,
  );

  eventBus.mountHandler(
    EventType.ExtensionInstalled,
    browser.runtime.onInstalled,
    onInstalledHandler,
  );

  eventBus.mountHandler(
    EventType.NewMessageReceived,
    browser.runtime.onMessage,
    messageHandler,
  );

  eventBus.mountHandler(
    EventType.ScheduleEvent,
    browser.alarms.onAlarm,
    alarmHandler,
  );

  eventBus.mountHandler(
    EventType.StorageChanged,
    browser.storage.onChanged,
    storageChangeHandler,
  );

  eventBus.mountHandler(EventType.DBDeletedEvent, globalThis, restoreDBHandler);

  eventBus.mountHandler(LoggerEventType.LogCreate, globalThis, newLogHandler);

  eventBus.addMessageSource(
    EventType.DownloadEvent,
    browser.downloads.onChanged,
  );

  eventBus.addMessageSource(
    EventType.DownloadCreated,
    browser.downloads.onCreated,
  );

  // Браузер не начинает ни одну загрузку, пока не получит ответ от обработчика
  // имени файла (или пока не истечёт время ожидания). Поэтому, как и остальные
  // обработчики, он должен быть назначен синхронно: иначе событие, разбудившее
  // service worker, потеряется, и задержка коснётся загрузок со всех сайтов
  const { promise: readyDownloadManager, resolve: setReadyDownloadManager } =
    Promise.withResolvers<DownloadManager>();
  const determiningFilenameHandler = (
    downloadItem: Downloads.DownloadItem,
    suggest: Function,
  ) => {
    // Чужие загрузки отпускаем сразу, не дожидаясь инициализации
    if (downloadItem.byExtensionId !== browser.runtime.id) return;

    readyDownloadManager.then((downloadManager) => {
      const isAsync = downloadManager.handleDeterminingFilenameEvent(
        downloadItem,
        suggest,
      );
      if (!isAsync) suggest();
    });
    return true;
  };
  // Когда начинается загрузка "рекомендует" имя для загружаемого файла.
  // Актуально только для chrome и реализовано исключительно во избежание
  // конфликтов с другими расширениями, которые могут назначать имена файлов.
  // @ts-ignore
  browser.downloads.onDeterminingFilename?.addListener(
    determiningFilenameHandler,
  );

  globalThis.indexedDBObject = await doDatabaseStuff();
  globalThis.settings = await getSettings();

  const downloadManager = await buildDownloadManager();
  await downloadManager.stabilizeInsideState({ logger });

  eventBus.on(
    EventType.DownloadEvent,
    downloadManager.handleDownloadEvent.bind(downloadManager),
  );
  eventBus.on(
    EventType.DownloadCreated,
    downloadManager.handleCreateEvent.bind(downloadManager),
  );

  setReadyDownloadManager(downloadManager);

  if (!settings.trackEventsOnDeterminingFilename) {
    // Браузер запоминает обработчик между запусками service worker,
    // поэтому при отключённой настройке его необходимо явно удалить
    // @ts-ignore
    browser.downloads.onDeterminingFilename?.removeListener(
      determiningFilenameHandler,
    );
  }

  const manifest = browser.runtime.getManifest();
  const IS_DEV = manifest.version.endsWith('.1');
  const haveDevIcon = Object.values(manifest.icons ?? {})[0].includes('dev');
  if (IS_DEV && !haveDevIcon) {
    // Устанавливаем спец. иконку, если определяем, что это дев сборка
    const browserAction = browser.browserAction ?? browser.action;
    await browserAction.setIcon({
      path: {
        '512': '/img/icons/dev/512.png',
        '256': '/img/icons/dev/256.png',
        '128': '/img/icons/dev/128.png',
        '96': '/img/icons/dev/96.png',
        '64': '/img/icons/dev/64.png',
        '48': '/img/icons/dev/48.png',
        '32': '/img/icons/dev/32.png',
        '16': '/img/icons/dev/16.png',
      },
    });
  }

  logger.info('Service worker is ready.');
}

self.addEventListener('unhandledrejection', (e) => errorHandler(e.reason));
main()
  .catch(errorHandler)
  .finally(() => eventBus.setReady());
