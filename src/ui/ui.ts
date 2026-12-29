import { el as buttonEl, style as buttonStyle } from "./button";
import { style as chapterListStyle } from "./ChapterList";
import { style as downloadPanelStyle } from "./DownloadPanel";
import { style as filterTabStyle } from "./FilterTab";
import { iconSprite } from "./icons";
import mduiCss from "./mdui.css";
import { el as settingEl, style as settingStyle } from "./setting";
import { style as testUIStyle } from "./TestUI";
import { initTheme } from "./theme";

function injectMduiStyles(shadowRoot: ShadowRoot) {
  const styleEl = document.createElement("style");
  styleEl.textContent = mduiCss;
  shadowRoot.prepend(styleEl);
}

export async function init() {
  const shadowHost = document.createElement("div");
  shadowHost.id = "nd-shadow-host";
  document.body.appendChild(shadowHost);
  const shadowRoot = shadowHost.attachShadow({ mode: "open" });

  injectMduiStyles(shadowRoot);
  shadowRoot.appendChild(iconSprite);
  shadowRoot.appendChild(buttonEl);
  shadowRoot.appendChild(settingEl);

  shadowRoot.appendChild(buttonStyle);
  shadowRoot.appendChild(settingStyle);
  shadowRoot.appendChild(downloadPanelStyle);
  shadowRoot.appendChild(filterTabStyle);
  shadowRoot.appendChild(chapterListStyle);
  shadowRoot.appendChild(testUIStyle);

  await initTheme(shadowHost);
}
