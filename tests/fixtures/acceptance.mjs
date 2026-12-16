// Hand-labelled source evidence. Do not derive this manifest from a previous scan.
export const evidence = {
  R01: ["src/users.service.ts", [[10,"await fetch"],[11,"process.env.EXAMPLE_API_KEY"],[12,"user.create"]]],
  R02: ["src/users.controller.ts",[[28,"this.removeUser()"],[33,"this.usersService.findAll()"]]],
  R03: ["src/hidden-links.ts",[[29,"constructor("],[33,"producer: Producer"]]],
  R04: ["src/main.ts",[[5,"this.prisma.order.findMany()"],[9,"this.prisma.order.findMany()"]]],
  R05: ["migrations/001_create_profiles.sql",[[3,"user_id uuid"],[13,"(invited_user_id)"]]],
  R06: ["prisma/schema.prisma",[[6,"model User"]]],
  R07: ["src/main.ts",[[4,'@Get("active")'],[6,"resolvePath()"]]],
  R08: ["apps/store/main.ts",[[3,'@Controller("orders")'],[7,'setGlobalPrefix("store")']]],
  R09: ["src/users.controller.ts",[[14,"@Post()"],[28,"@Delete("]]],
  R10: ["src/async-flows.ts",[[17,"kafka.emit("],[27,"@EventPattern("]]],
  R11: ["src/main.ts",[[52,'ping()'],[54,"UnknownDto"]]],
  R12: ["src/main.ts",[[1,'from "fixture-helper"']]],
};
export const prohibited = {
  R01: "table:Post", R02: "write", R03: "too-many-dependencies", R04: "ProxyController",
  R06: ["model","entity"], R07: "resolvePath", R08: "test-only",
  R09: "route:DELETE:/api/users/:id", R10: "send-email", R11: "() => string", R12: "node_modules/",
};
export const foreignKeys = ["user_id","invited_user_id"];
