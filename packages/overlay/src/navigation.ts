// Moves inside a single-page app (ADR-021): the Navigation API's notice where there is one, otherwise a look at
// location.pathname every second. history.pushState is not wrapped, since that would change the page's globals.

type NavigationLike = EventTarget;

export function watchPath(onChange: (pathname: string) => void, win: Window = window): () => void {
  let last = win.location.pathname;
  const check = () => {
    const now = win.location.pathname;
    if (now === last) return;
    last = now;
    onChange(now);
  };
  const navigation = (win as Window & { navigation?: NavigationLike }).navigation;
  if (navigation && typeof navigation.addEventListener === "function") {
    navigation.addEventListener("currententrychange", check);
    return () => navigation.removeEventListener("currententrychange", check);
  }
  const timer = win.setInterval(check, 1000);
  return () => win.clearInterval(timer);
}
