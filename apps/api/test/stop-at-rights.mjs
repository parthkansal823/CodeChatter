// Loaded into a test's own API (node --import), with any-input.mjs: a room's rights are asked for as always, and then the request stops there and
// says which it was. So every route can be tried as the owner without doing anything. Never loaded by the app.
import "reflect-metadata";

import { HttpException } from "@nestjs/common";

import { RoomsService } from "../dist/rooms/rooms.service.js";

const require = RoomsService.prototype.require;
RoomsService.prototype.require = async function (roomId, userId, action) {
  await require.call(this, roomId, userId, action);
  throw new HttpException({ message: "stopped here", code: action }, 418);
};
