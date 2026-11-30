import { onRequestGet as chatGet, onRequestPost as chatPost } from "../../../chat.js";
export const onRequestGet = context => chatGet(context);
export const onRequestPost = context => chatPost(context);
