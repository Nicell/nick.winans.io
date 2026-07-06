import { thumbHashBase64ToDataURL } from "../lib/thumbhash";

const loaded = new WeakSet<HTMLElement>();

function loadPreview(element: HTMLElement) {
  if (loaded.has(element)) return;

  const hash = element.dataset.thumbhash;
  if (!hash) return;

  element.style.setProperty("--thumbhash", `url(${thumbHashBase64ToDataURL(hash)})`);
  element.classList.add("has-thumbhash");

  const image = element.querySelector("img");
  if (image?.complete) {
    element.classList.add("has-image");
  } else {
    image?.addEventListener(
      "load",
      () => {
        element.classList.add("has-image");
      },
      { once: true },
    );
  }

  loaded.add(element);
}

function loadThumbhashPreviews() {
  document.querySelectorAll<HTMLElement>("[data-thumbhash]").forEach(loadPreview);
}

document.addEventListener("astro:page-load", loadThumbhashPreviews);
loadThumbhashPreviews();
