import { createTextShareHandlers } from "../text-share.js";

const handlers = createTextShareHandlers();
export const onRequestPost = context => handlers.listBrowser(context);
