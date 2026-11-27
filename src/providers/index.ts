import type { Settings } from "../shared/settings";
import { anthropicProvider } from "./anthropic";
import type { Provider } from "./types";

// Register new providers here (and add their settings to shared/settings.ts).
const PROVIDERS: Record<Settings["provider"], Provider> = {
  anthropic: anthropicProvider,
};

export function providerFor(settings: Settings): Provider {
  return PROVIDERS[settings.provider];
}
