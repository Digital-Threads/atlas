import type { DataFields } from "../src/core/types";
import { msg } from "./i18n";

export function fieldText(fields?:DataFields) {
  if(!fields)return "";
  return [fields.data && msg("Данные операции")+" · "+fields.data.join(", "),
    fields.input && msg("Данные из переменной")+" · "+fields.input.join(", "),
    fields.result && msg("Свойства результата")+" · "+fields.result.join(", "),
    fields.where && msg("Условия отбора")+" · "+fields.where.join(", "),
    fields.select && msg("Выбранные поля")+" · "+fields.select.join(", ")].filter(Boolean).join(" / ");
}
