// Must stay first: the polyfills must exist before any shared module runs.
import "./src/polyfills";
import { initializeGT } from "gt-i18n";
import { registerRootComponent } from "expo";

import App from "./src/App";

void initializeGT({ defaultLocale: "en" });
registerRootComponent(App);
