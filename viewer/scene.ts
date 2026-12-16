import { msg } from "./i18n";
import { kinds, protocols } from "./labels";
import type { FlowStep } from "../src/core/request-flow";

export const names = {
  entry: msg("HTTP-запрос"), handler: msg("Контроллер"), call: msg("Метод"), read: msg("Чтение"), write: msg("Запись"),
  external: msg("Внешний API"), config: msg("Настройка"), publish: msg("Сообщение"),
};

export const verbs = {
  entry: "", handler: msg("обрабатывает"), call: msg("вызов"), read: msg("читает?"), write: msg("пишет?"),
  external: msg("запрос"), config: msg("читает"), publish: msg("публикует"),
};

export function title(step: FlowStep) {
  if (step.remote) return step.remote.operation;
  return step.label.replace(/^https?:\/\//, "");
}

export const gapTitles = {
  external:msg("Внешняя библиотека"), interface:msg("Только тип"), abstract:msg("Метод без тела"),
  preview:msg("Нет фрагмента"), ambiguous:msg("Несколько реализаций"), unresolved:msg("Метод не найден"),
  binding:msg("Нет привязки"), dynamic:msg("Класс из фабрики"), accessor:msg("Вызов через геттер"), collection:msg("Метод массива"),
};

export function stepName(step: FlowStep) {
  if (step.branch && !step.remote) return step.branch==="catch" ? msg("Обработка ошибки") : msg("Вызов в callback");
  if (step.gap) return gapTitles[step.gap.kind];
  if (step.remote) return [protocols[step.remote.protocol],step.remote.applications?.to ?? step.remote.destination ?? msg("Адресат не подтверждён"),
    step.branch==="catch"?msg("Обработка ошибки"):step.branch?msg("Вызов в callback"):undefined].filter(Boolean).join(" · ");
  if(step.rule==="go.handler")return step.kind==="entry"?"HTTP · Go":msg("Обработчик")+" · Go";
  if(step.rule==="grpc.factory" || step.rule==="grpc.inferred")return step.kind==="entry"?"gRPC":msg("Обработчик gRPC");
  if (step.rule==="function") return msg("Функция");
  if (step.rule==="consumer") return msg("Обработчик");
  if (step.kind==="entry" && step.rule==="grpc") return "gRPC";
  if (step.kind==="entry" && ["queue","scheduled_job","message_topic"].includes(step.rule)) return kinds[step.rule];
  if (step.rule === "graphql.resolver") return "GraphQL";
  if (step.rule === "resolver") return msg("Резолвер");
  return names[step.kind];
}

export function explainGap(gap:NonNullable<FlowStep["gap"]>) {
    const explanation={
      external:(msg("Код использует пакет")+" ")+gap.package+msg(". Его реализация находится за пределами проекта. Ниже видно, как её вызывают."),
      interface:msg("В коде указан только тип зависимости. Проверьте, какой класс зарегистрирован для неё в providers модуля NestJS."),
      abstract:msg("В исходнике есть объявление метода без тела. Проверьте, какой класс реализует этот метод."),
      preview:msg("Atlas нашёл реализацию, но её текст не попал в отчёт. Откройте указанную строку в проекте."),
      ambiguous:msg("Найдено несколько кандидатов. Проверьте импорт и регистрацию зависимости в модуле вызывающего класса."),
      binding:msg("Для этого модуля не удалось определить поставщика зависимости. Проверьте токен в @Inject и providers."),
      collection:msg("Это операция над массивом. Набор элементов и вызовы для каждого из них зависят от данных при запуске."),
      accessor:msg("Геттер возвращает функцию. Проверьте в его объявлении, какому объекту передаётся вызов."),
      dynamic:msg("Базовый класс создаёт функция. Проверьте, какую реализацию она возвращает при запуске."),
      unresolved:msg("Atlas видит вызов, но не нашёл реализацию. Проверьте импорт, имя метода и файлы, включённые в сканирование."),
    };
    return explanation[gap.kind];
}

export function describe(step: FlowStep) {
  const label = title(step);
  if (step.gap) {
    return [label,explainGap(step.gap)];
  }
  if (step.remote?.automatic) return [label,msg("По контракту и регистрации сервера возможен переход к")+" "+step.label+msg(". Фактический вызов не проверялся.")];
  if(step.rule==="grpc.inferred")return [label,msg("Метод найден по импорту контроллера, пакету сервера и установленному контракту. Проверьте регистрацию при запуске.")];
  if(step.rule==="grpc.factory")return [label,msg("Фабрика gRPC возвращает обработчик. Проверьте подключение к серверу и версию контракта.")];
  if (step.rule==="go.handler")return [label,msg("Регистрация маршрута Go. Внешний префикс, домен и условия подключения проверьте в коде маршрутизатора.")];
  if (step.remote) return [label, step.remote.status === "linked"
    ? (msg("Привязка клиента и объявление операции ведут к")+" ") + step.label + msg(". Фактический вызов не проверялся.")
    : (msg("Найден клиент")+" ") + step.remote.client + msg(". Путь заканчивается на границе сервиса.")];
  if (step.rule==="function") return [label,msg("Вызов функции. Откройте определение, чтобы проверить условия и возвращаемое значение.")];
  if (step.rule === "graphql.resolver") return [msg("Операция GraphQL"), msg("Публичное поле связано с методом резолвера по декоратору.")];
  if (step.rule === "resolver") return [msg("Резолвер GraphQL"), (msg("Метод")+" ") + label + (" "+msg("обрабатывает выбранное поле."))];
  if (step.rule==="consumer" && step.evidence[0].rule==="grpc")
    return [msg("Обработчик gRPC"),msg("Декоратор @GrpcMethod связывает операцию с этим методом. Вызов клиента требует отдельной проверки.")];
  if (step.rule==="consumer") return [msg("Обработчик"),msg("Здесь начинается обработка задачи или сообщения.")];
  switch (step.kind) {
    case "read": case "write":
      return [(step.kind === "read" ? (msg("Возможное чтение из")+" ") : (msg("Возможная запись в")+" ")) + label,
        (msg("В коде есть вызов")+" ") + (step.operation ?? step.rule) + msg(". Связь с данными определена по соглашениям ORM. Обращение к базе не подтверждено.")];
    case "external":
      return [step.awaited ? msg("Ожидание ответа API") : msg("Внешний вызов"),
        (step.awaited ? (msg("Метод ждёт завершения")+" ") : (msg("В коде есть вызов")+" ")) + step.rule + ". " +
        (step.awaited ? step.guards?.some(g=>g.kind==="try") ? msg("Вызов находится в блоке try с обработкой ошибки.") : msg("Если промис отклонится, выполнение по этой ветке прервётся.") : msg("Отправка запроса и ответ сервера не проверялись."))];
    case "config": return [msg("Чтение настройки"), (msg("Метод обращается к")+" ") + label + msg(". Значение и наличие переменной в окружении неизвестны.")];
    case "entry": return [msg("Точка входа"), msg("Отсюда запрос попадает в контроллер. Стрелки показывают возможные вызовы по коду. Выберите шаг, чтобы увидеть строку вызова.")];
    case "handler": return [msg("Обработчик запроса"), (msg("NestJS связывает этот маршрут с")+" ") + label + msg(". Декораторы видны в исходнике.")];
    case "publish": return [msg("Отправка сообщения"), msg("Найден вызов отправителя. Доставка сообщения не подтверждена.")];
    case "call": return [msg("Вызов метода"), (msg("В исходнике найден вызов")+" ") + label + msg(". Переключайтесь между местом вызова и реализацией метода.")];
  }
}

const regular = { width: 192, height: 78 };
export type Point = { x: number; y: number };

// Keep the original step numbers for the rail, deep links, source and keyboard.
export function branchView(steps: FlowStep[], selected: number) {
  const path = new Set<number>();
  for (let i: number | undefined = selected; i !== undefined; i = steps[i].parent) path.add(i);
  // On entry also show the handler's first calls. Never connect siblings in sequence.
  const visible = steps.flatMap((step,i) => path.has(i) || step.parent === selected ||
    (selected === 0 && step.parent === 1) ? [i] : []);
  return { path, visible };
}

// Every call site has its own position, including a final reference to a cycle.
// Retain source order across siblings without implying a call between them.
export function layout(steps: Pick<FlowStep,"parent">[], horizontal: boolean, aspect = 1, availableHeight = Infinity, branchWidth?:number, columnGap=112) {
  const children: number[][] = steps.map(() => []);
  steps.forEach((s, i) => { if (s.parent !== undefined) children[s.parent].push(i); });
  const points: Point[] = [];
  let leaf = 0;
  function place(i: number, level: number): number {
    const sub = children[i].map(c => place(c, level + 1));
    const center = sub.length ? (sub[0] + sub[sub.length - 1]) / 2 : leaf++;
    points[i] = {x:level,y:center};
    return center;
  }
  if (steps.length) place(0, 0);
  // Give wide fans of calls room for method names when height limits the scale.
  const dense = horizontal && (steps.length > 7 || leaf > 3);
  const gap = branchWidth ? columnGap : dense ? 66 : 120;
  const depth = Math.max(0,...points.map(p=>p.x));
  const row = branchWidth ? 96 : dense ? 86 : 112;
  const card = branchWidth ? {width:branchWidth,height:78} : dense ? {
    width:Math.max(192,Math.min(400,Math.floor(((row*leaf-16)*aspect - depth*gap)/(depth+1)))),
    height:70,
  } : regular;
  const rowHeight = Math.max(branchWidth && availableHeight<210 ? 110 : 118,Math.min(144,Math.floor((availableHeight-card.height)/Math.max(1,depth))));
  for (const p of points) {
    const {x,y}=p;
    p.x = horizontal ? x*(card.width + gap) : y*(card.width+18);
    p.y = horizontal ? y*row : x*rowHeight;
  }
  const width = Math.max(0, ...points.map(p => p.x)) + card.width;
  const height = Math.max(0, ...points.map(p => p.y)) + card.height;
  return { points, width, height, card };
}
