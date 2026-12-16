import { appPlaywrightConfig } from "examples-page/testing/playwright";

export default appPlaywrightConfig({ app: "demo", env: { PAVIA_DEMO_CONFIRM_MS: "2000" } });
