export const integrationSites={
  "package.json":JSON.stringify({name:"shop",dependencies:{"@nestjs/common":"11","@nestjs/core":"11","@store/events":"^2.4.0","ship-sdk":"3.1.0"}}),
  "src/ship.controller.ts":[
    'import {ShipClient as Orders} from "ship-sdk";',
    'import {orderContract as order} from "@store/events/v2/orders";',
    'import {orderContract as missing} from "@store/events/v1/orders";',
    '@Controller("ship") class ShipController {',
    '  private client=new Orders({token:"not-a-real-credential"});',
    '  @Post() submit(){this.client.ship();this.send(order);this.send(missing);return this.skip(order)}',
    '  private send(contract){return this.producer.sendAwaitable(contract,{})}',
    '  private skip(contract){return this.producer.sendAwaitable(other,{})}',
    '}',
  ].join("\n"),
  "src/worker.ts":[
    'import {ContractHandler as On} from "messaging";',
    'import {orderContract} from "@store/events/v2/orders";',
    '@Injectable() class Worker {',
    '  @On(orderContract) handle(){this.persist()}',
    '  persist(){}',
    '  @On(local) skip(){}',
    '}',
  ].join("\n"),
};
