import {scanSource} from "./scan-source.mjs";

export const libraryProject=()=>scanSource({
  "src/policy.ts": `export const eligible = (days:number) => {
  if(days<0)return false;
  return withinLimit(days);
};
export function withinLimit(days:number) {
  if(days===0) return LoanState.PENDING;
  return days<=14 ? LoanState.PENDING : LoanState.LATE;
}
export const archive = function(){return "oldCatalogue";}
export let dynamic = () => true;
export function cycle(){return cycle();}
`,
  "src/index.ts": 'export {eligible as checked, cycle} from "./policy";',
  "src/other.ts": "export const eligible=()=>false;",
  "src/policy.spec.ts": "export function inTestOnly(){return true;}",
  "src/app.ts": `import {Controller, Post, Get, Module, Injectable} from "@nestjs/common";
import {checked as accept, cycle} from "./index";
import * as policy from "./policy";
import {type archive} from "./policy";
@Injectable() class LibraryService {
  create(days:number) {
    if(days)accept(days);
    return accept(days+1);
  }
  hidden(accept:()=>boolean) {return accept();}
  indirect(){return policy.dynamic();}
  wrong(){return archive();}
}
@Controller("loans") class LibraryController {
  constructor(private readonly library:LibraryService){}
  @Post() apply(){return this.library.create(3);}
  @Get() lookup(){return policy.withinLimit(10);}
  @Get("cycle") loop(){return cycle();}
}
@Module({controllers:[LibraryController],providers:[LibraryService]}) export class LendingModule {}
@Controller("newspapers") class NewsController {
  constructor(private readonly library:LibraryService){}
  @Get() latest(){return 1;}
}
@Module({imports:[LendingModule],controllers:[NewsController]}) export class NewsModule {}`
});
