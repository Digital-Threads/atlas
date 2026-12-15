import { msg } from "./i18n";
import { historyTable } from "../src/core/data-history";
import type { Item } from "../src/core/impact";
import { Icon } from "./icon";
import { Button } from "./ui";
import type { DataProps } from "./data-workspace";

const keys = [["engine",msg("Движок")],["partitionBy","PARTITION BY"],["primaryKey","PRIMARY KEY"],
  ["orderBy","ORDER BY"],["ttl","TTL"]] as const;

export function ClickHouse({catalog,page,move,item,objects}:DataProps & {item:Item;objects:Item[]}) {
  const facts = item.clickhouse!;
  const view = item.type==="materialized_view";
  const resolve = (name:string) => {
    const table = historyTable(catalog,item,name);
    return table?.clickhouse ? table : undefined;
  };
  const target = facts.target && resolve(facts.target);
  const storage = target || item;
  const follow = (node:Item) => move({tab:"data",mode:"clickhouse",pick:node.id,project:page.project});
  const links = view ? [] : objects.flatMap(node=>{
    if (node.project!==item.project || node.type!=="materialized_view") return [];
    const data = node.clickhouse!;
    const list = [];
    if (data.sources?.some(n=>resolve(n)===item)) list.push({node,relation:msg("Читает из таблицы")});
    if (data.target && resolve(data.target)===item) list.push({node,relation:msg("Записывает в таблицу")});
    return list;
  });
  const endpoint = (name:string) => {
    const node = resolve(name);
    return node ? <Button key={name} onClick={()=>follow(node)}><Icon name="read"/>{name}<Icon name="right" size={15}/></Button>
      : <span key={name}>{name}<small>{msg("Вне схемы")}</small></span>;
  };
  return <div className="ch-view">
    {view && <div className="ch-flow" aria-label={msg("Путь данных")}>
      <div><small>{msg("Источник")}</small>{facts.sources?.length ? facts.sources.map(endpoint) : <span>{msg("Неизвестен")}</span>}</div>
      <Icon name="arrow"/>
      <div className="ch-center"><small>{msg("Материализованное представление")}</small><strong>{item.label}</strong></div>
      <Icon name="arrow"/>
      <div><small>{msg("Цель")}</small>{facts.target ? endpoint(facts.target) : <span>{facts.engine ? msg("Собственное хранение") : msg("Неизвестна")}</span>}</div>
    </div>}
    <div className="ch-heading">
      <h3>{target ? (msg("Хранение в")+" ")+target.label : view ? msg("Параметры представления") : msg("Параметры таблицы")}</h3>
      {storage.type==="table" && <Button variant="link" onClick={()=>move({tab:"data",root:storage.id,project:item.project})}>
        <Icon name="read"/>{msg("На схеме")}<Icon name="right" size={14}/></Button>}
    </div>
    <dl>{keys.map(([name,label])=>{
      const value = storage.clickhouse?.[name];
      return <div key={name}><dt>{label}</dt><dd>{value || <span>{msg("Не указано")}</span>}</dd></div>;
    })}</dl>
    {!view && <><h3>{msg("Материализованные представления ·")+" "}{links.length}</h3>
      {links.map(({node,relation})=><Button className="lib-row" key={node.id+relation} onClick={()=>follow(node)}>
        <Icon name="handler"/><span>{node.label}<small>{relation}</small></span><Icon name="right"/>
      </Button>)}</>}
    <p className="data-note">{msg("Показаны явные объявления из снимка. Значения по умолчанию не вычисляются.")}</p>
  </div>;
}
