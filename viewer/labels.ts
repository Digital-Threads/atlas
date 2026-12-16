import type { Item } from "../src/core/impact";
import { msg } from "./i18n";
export function declaredModule(item:Item) {
  return item.type==="module" && (item.moduleIssues!==undefined || !!item.line);
}

export const kinds: Record<string, string> = {
  adapter:msg("Адаптер"), port:msg("Порт"), use_case:msg("Сценарий"), dto:"DTO", package:msg("Пакет"),
  constraint:msg("Ограничение"), message_broker:msg("Брокер"), interceptor:msg("Перехватчик"), middleware:"Middleware", pipe:"Pipe",
  decorator:msg("Декоратор"), build_stage:msg("Этап сборки"), ingress:"Ingress", pipeline_job:msg("Задание CI"),
  secret:msg("Секрет"), infrastructure_service:msg("Инфраструктура"), container_image:msg("Образ"), config_map:"ConfigMap",
  project: msg("Проект"), file: msg("Файл"), folder: msg("Папка"), module: msg("Модуль"), method: msg("Метод"), function: msg("Функция"),
  service: msg("Сервис"), provider: msg("Провайдер"), controller: msg("Контроллер"), guard: "Guard", test: msg("Тест"),
  rpc_contract: msg("Контракт gRPC"), rpc_field: msg("Поле ответа gRPC"), route: "HTTP", graphql_operation: "GraphQL", unresolved_operation: msg("Без адреса"),
  queue: msg("Очередь"), message_topic: msg("Событие"), scheduled_job: msg("Расписание"), processor: msg("Обработчик"),
  table: msg("Таблица"), column: msg("Поле"), schema: msg("Схема"), model: msg("Модель"), index: msg("Индекс"), entity: msg("Сущность"),
  database: msg("База"), migration: msg("Миграция"), materialized_view: msg("Представление"), repository: msg("Репозиторий"),
  deployment: msg("Развёртывание"), container: msg("Контейнер"), environment: msg("Окружение"), workflow: msg("Процесс"),
  environment_variable: msg("Переменная"), config: msg("Настройки"), risk: msg("Риск"), library: msg("Библиотека"), external_api: msg("Внешний API"),
};

export const protocols = {outbox:"Outbox",grpc:"gRPC",http:"HTTP",graphql:"GraphQL",nats:"NATS",kafka:"Kafka",bull:"Bull"};
export const statuses = { linked:msg("Связь найдена"), external:msg("Внешний сервис"), ambiguous:msg("Несколько адресатов"),
  incompatible:msg("Пути не совпадают"), unresolved:msg("Не подтверждена") };
export const reasons: Record<string, string> = {
  unknown_sender: msg("Контракт найден. Не удалось проследить все вызовы до приложения-отправителя."),
  client_registration_conflict: msg("Проверьте регистрацию клиента gRPC. Найдено несколько настроек или пакет клиента отличается от пакета сервера."),
  client_registration_unverified: msg("В регистрации клиента не удалось подтвердить транспорт gRPC и пакет. Проверьте, какие настройки получает клиент при запуске."),
  shared_sender: msg("У общего клиента несколько приложений-отправителей. Сверьте адрес в каждом из них."),
  unverified_rpc_address: msg("Операция совпала с фабрикой обработчиков. Проверьте адрес сервера в настройках клиента."),
  address_conflict: msg("В этом приложении найден маршрут без добавленной части. Уточните, должен ли клиент добавлять её, и проверьте правила шлюза."),
  endpoint_mismatch: msg("Адрес запроса отличается от пути к схеме GraphQL в выбранном окружении."),
  unknown_operation: msg("Не удалось выделить одно корневое поле GraphQL. Проверьте документ и выбранную операцию."),
  channel_scope: msg("Настройки отправителя и подписчика расходятся. Переход не подтверждён."),
  dynamic_path: msg("Часть пути формируется при выполнении. По коду нельзя однозначно выбрать маршрут."),
  unknown_service: msg("Имя сервиса gRPC не удалось получить из исходников. Проверьте, попал ли в отчёт файл с объявлением константы сервиса. Если файл исключён через .gitignore, укажите путь к нему в grpcDeclarations нужного проекта в atlas.workspace.yaml."),
  prefix_mismatch: msg("Путь запроса не соответствует префиксу шлюза для этого клиента."),
  collection_registration: msg("Общий обработчик Payload и регистрация коллекции найдены. Отдельный метод для этого адреса не подтверждён."),
  missing_binding: msg("В составе системы не указано назначение этого клиента."),
  missing_project: msg("Репозиторий получателя недоступен."), missing_handler: msg("Подходящий метод не найден."),
  installed_conflict: msg("Установленный пакет, объявленная зависимость или lock-файл указывают на разные версии. Проверьте сборку клиента."),
  missing_client_operation: msg("Операция не найдена в установленной схеме клиента."),
  schema_changed: msg("Вход или ответ RPC изменился. Проверьте поля сообщений перед переходом к реализации."),
  missing_contract: msg("Нет декларации этой операции в указанном контракте."),
  missing_publisher: msg("Есть запись в outbox. Отправка в заданный канал в коде не найдена."),
  multiple_publishers: msg("У темы несколько отправителей с разными настройками. Нужна проверка привязки."),
  multiple_routes: msg("В выбранном приложении несколько подходящих маршрутов."),
  multiple_handlers: msg("Обнаружено несколько подходящих методов."), multiple_contracts: msg("Найдено несколько контрактов."),
  missing_source: msg("Место реализации неизвестно."), version_mismatch: msg("Версия зависимости у клиента или получателя отличается от версии исходников контракта. Совместимость не подтверждена."),
  unknown_version: msg("Точная версия зависимости неизвестна."),
};

export const relations: Record<string,string> = {
  exports:msg("Экспорт"), provides:msg("Поставщик"), implements:msg("Реализация"), decorates:msg("Декоратор"), validates:msg("Проверка"),
  returns:msg("Результат"), processes:msg("Обработчик"), creates:msg("Создание"), alters:msg("Изменение"), drops:msg("Удаление"),
  indexes:msg("Индекс"), triggers:msg("Запуск"), builds:msg("Сборка"), publishes:msg("Выпуск"), deploys:msg("Деплой"), exposes:msg("Доступ"),
  configures:msg("Настройка"), runs_in:msg("Окружение"), targets:msg("Назначение"),
  connects_to:msg("Соединение"), uses:msg("Использование"), contains:msg("Содержит"), depends_on:msg("Зависимость"),
  calls:msg("Вызов"), declares:msg("Объявление"), reads:msg("Чтение"), writes:msg("Запись"), handles:msg("Обработка"), has_method:msg("Метод"),
  has_column:msg("Поле"), references:msg("Ссылка"), imports:msg("Импорт"), injects:msg("Внедрение"),
  publishes_to:msg("Публикация"), delivers_to:msg("Получатель"), enqueues:msg("Очередь"), schedules:msg("Расписание"), tests:msg("Связанный тест"),
};

export const severity: Record<string, string> = { critical: msg("Критический"), high: msg("Высокий"), medium: msg("Средний"), low: msg("Низкий") };
