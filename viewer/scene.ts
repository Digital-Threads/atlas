import { protocols } from "./labels";
import type { FlowStep } from "../src/core/request-flow";

export const names = {
  entry: "HTTP-запрос", handler: "Контроллер", call: "Метод", read: "Чтение", write: "Запись",
  external: "Внешний API", config: "Настройка", publish: "Сообщение",
};

export const verbs = {
  entry: "", handler: "обрабатывает", call: "вызов", read: "читает?", write: "пишет?",
  external: "запрос", config: "читает", publish: "публикует",
};

export function title(step: FlowStep) {
  if (step.remote) return step.remote.operation;
  return step.label.replace(/^https?:\/\//, "");
}

export function stepName(step: FlowStep) {
  if (step.remote) return (protocols[step.remote.protocol]) + " · " + (step.remote.destination ?? "?");
  if (step.rule === "graphql.resolver") return "GraphQL";
  if (step.rule === "resolver") return "Резолвер";
  return names[step.kind];
}

export function describe(step: FlowStep) {
  const label = title(step);
  if (step.remote) return [label, step.remote.status === "linked"
    ? "Привязка клиента и объявление операции ведут к " + step.label + ". Фактический вызов не проверялся."
    : "Найден клиент " + step.remote.client + ". Путь заканчивается на границе сервиса."];
  if (step.rule === "graphql.resolver") return ["Операция GraphQL", "Публичное поле связано с методом резолвера по декоратору."];
  if (step.rule === "resolver") return ["Резолвер GraphQL", "Метод " + label + " обрабатывает выбранное поле."];
  switch (step.kind) {
    case "read": case "write":
      return [(step.kind === "read" ? "Возможное чтение из " : "Возможная запись в ") + label,
        "В коде есть вызов " + (step.operation ?? step.rule) + ". Связь с данными определена по соглашениям ORM. Обращение к базе не подтверждено."];
    case "external":
      return [step.awaited ? "Ожидание ответа API" : "Внешний вызов",
        (step.awaited ? "Метод ждёт завершения " : "В коде есть вызов ") + step.rule + ". " +
        (step.awaited ? step.guards?.some(g=>g.kind==="try") ? "Вызов находится в блоке try с обработкой ошибки." : "Если промис отклонится, выполнение по этой ветке прервётся." : "Отправка запроса и ответ сервера не проверялись.")];
    case "config": return ["Чтение настройки", "Метод обращается к " + label + ". Значение и наличие переменной в окружении неизвестны."];
    case "entry": return ["Точка входа", "Маршрут определён по декораторам NestJS. Далее показаны найденные в исходнике вызовы."];
    case "handler": return ["Обработчик запроса", "NestJS связывает этот маршрут с " + label + ". Декораторы видны в исходнике."];
    case "publish": return ["Отправка сообщения", "Найден вызов отправителя. Доставка сообщения не подтверждена."];
    case "call": return ["Вызов метода", "В исходнике найден вызов " + label + ". Переключайтесь между местом вызова и реализацией метода."];
  }
}

export const card = { width: 192, height: 78 };
export type Point = { x: number; y: number };

// Every call site has its own position, including a final reference to a cycle.
// Retain source order across siblings without implying a call between them.
export function layout(steps: FlowStep[], horizontal: boolean) {
  const children: number[][] = steps.map(() => []);
  steps.forEach((s, i) => { if (s.parent !== undefined) children[s.parent].push(i); });
  const points: Point[] = [];
  let leaf = 0;
  function place(i: number, level: number): number {
    const sub = children[i].map(c => place(c, level + 1));
    const center = sub.length ? (sub[0] + sub[sub.length - 1]) / 2 : leaf++;
    points[i] = horizontal ? { x: level * 312, y: center * 112 } : { x: center * 210, y: level * 144 };
    return center;
  }
  if (steps.length) place(0, 0);
  const width = Math.max(0, ...points.map(p => p.x)) + card.width;
  const height = Math.max(0, ...points.map(p => p.y)) + card.height;
  return { points, width, height };
}
