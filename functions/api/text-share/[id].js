import { createTextShareHandlers } from "../text-share.js";

const handlers = createTextShareHandlers();
export const onRequestGet = context => handlers.get(context);
export const onRequestPatch = context => handlers.update(context);
export const onRequestDelete = context => handlers.delete(context);
