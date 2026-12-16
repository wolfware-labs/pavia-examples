import { openPanel } from "examples-page/panel";

/** Connects the lab to the server and logs the session's frames. */
export async function mountLab(section: HTMLElement): Promise<void> {
  await openPanel(section);
}
