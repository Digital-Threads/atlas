export const kinds: Record<string, string> = {
  adapter:"Адаптер", port:"Порт", use_case:"Сценарий", dto:"DTO", package:"Пакет",
  constraint:"Ограничение", message_broker:"Брокер", interceptor:"Перехватчик", middleware:"Middleware", pipe:"Pipe",
  decorator:"Декоратор", build_stage:"Этап сборки", ingress:"Ingress", pipeline_job:"Задание CI",
  secret:"Секрет", infrastructure_service:"Инфраструктура", container_image:"Образ", config_map:"ConfigMap",
  project: "Проект", file: "Файл", folder: "Папка", module: "Модуль", method: "Метод", function: "Функция",
  service: "Сервис", provider: "Провайдер", controller: "Контроллер", guard: "Guard", test: "Тест",
  rpc_contract: "Контракт gRPC", rpc_field: "Поле ответа gRPC", route: "HTTP", graphql_operation: "GraphQL", unresolved_operation: "Без адреса",
  queue: "Очередь", message_topic: "Событие", scheduled_job: "Расписание", processor: "Обработчик",
  table: "Таблица", column: "Поле", schema: "Схема", model: "Модель", index: "Индекс", entity: "Сущность",
  database: "База", migration: "Миграция", materialized_view: "Представление", repository: "Репозиторий",
  deployment: "Развёртывание", container: "Контейнер", environment: "Окружение", workflow: "Процесс",
  environment_variable: "Переменная", config: "Настройки", risk: "Риск", library: "Библиотека", external_api: "Внешний API",
};

export const protocols = {outbox:"Outbox",grpc:"gRPC",http:"HTTP",graphql:"GraphQL",nats:"NATS",kafka:"Kafka",bull:"Bull"};
export const statuses = { linked:"Связь найдена", external:"Внешний сервис", ambiguous:"Несколько адресатов",
  incompatible:"Версии различаются", unresolved:"Нет связи" };
export const reasons: Record<string, string> = {
  endpoint_mismatch: "Адрес запроса отличается от пути к схеме GraphQL в выбранном окружении.",
  unknown_operation: "Не удалось выделить одно корневое поле GraphQL. Проверьте документ и выбранную операцию.",
  unknown_service: "Имя сервиса gRPC не удалось получить из исходников. Проверьте объявление константы и сгенерированный клиент.",
  prefix_mismatch: "Путь запроса не соответствует префиксу шлюза для этого клиента.",
  missing_binding: "В составе системы не указано назначение этого клиента.",
  missing_project: "Репозиторий получателя недоступен.", missing_handler: "Подходящий метод не найден.",
  installed_conflict: "Установленный пакет, объявленная зависимость или lock-файл указывают на разные версии. Проверьте сборку клиента.",
  missing_client_operation: "Операция не найдена в установленной схеме клиента.",
  schema_changed: "Вход или ответ RPC изменился. Проверьте поля сообщений перед переходом к реализации.",
  missing_contract: "Нет декларации этой операции в указанном контракте.",
  missing_publisher: "Есть запись в outbox. Отправка в заданный канал в коде не найдена.",
  multiple_publishers: "У темы несколько отправителей с разными настройками. Нужна проверка привязки.",
  multiple_handlers: "Обнаружено несколько подходящих методов.", multiple_contracts: "Найдено несколько контрактов.",
  missing_source: "Место реализации неизвестно.", version_mismatch: "Версии зависимости и контракта расходятся. Совместимость неизвестна.",
  unknown_version: "Точная версия зависимости неизвестна.",
};

export const relations: Record<string,string> = {
  exports:"Экспорт", provides:"Поставщик", implements:"Реализация", decorates:"Декоратор", validates:"Проверка",
  returns:"Результат", processes:"Обработчик", creates:"Создание", alters:"Изменение", drops:"Удаление",
  indexes:"Индекс", triggers:"Запуск", builds:"Сборка", publishes:"Выпуск", deploys:"Деплой", exposes:"Доступ",
  configures:"Настройка", runs_in:"Окружение", targets:"Назначение",
  connects_to:"Соединение", uses:"Использование", contains:"Содержит", depends_on:"Зависимость",
  calls:"Вызов", declares:"Объявление", reads:"Чтение", writes:"Запись", handles:"Обработка", has_method:"Метод",
  has_column:"Поле", references:"Ссылка", imports:"Импорт", injects:"Внедрение",
  publishes_to:"Публикация", delivers_to:"Получатель", enqueues:"Очередь", schedules:"Расписание", tests:"Связанный тест",
};

export const severity: Record<string, string> = { critical: "Критический", high: "Высокий", medium: "Средний", low: "Низкий" };
