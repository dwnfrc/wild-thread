import { impl } from "./impl";
import { project } from "./project";
import { site } from "./site";
import { thread } from "./thread";
import { transfer } from "./transfer";

export const router = impl.router({ site, project, thread, transfer });
export type Router = typeof router;
