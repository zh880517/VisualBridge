#!/usr/bin/env node

import path from "node:path";
import { createDynamicMcpTools, createMcpPorts } from "./runtime.js";
import { serveMcpStdio } from "./stdio.js";

const projectRoot = path.resolve(process.env.VISUALBRIDGE_WORKSPACE ?? process.cwd());
const options = {
  projectRoot,
  ...(process.env.VISUALBRIDGE_PROJECT_FILE === undefined ? {} : { projectFileName: process.env.VISUALBRIDGE_PROJECT_FILE }),
};
const ports = await createMcpPorts(options);
const dynamic = await createDynamicMcpTools(options);
await serveMcpStdio(ports, { name: "visualbridge", version: "2.0.0" }, dynamic);
