// No "use client" here: app/layout.tsx (a server component) needs the text itself. Taken from a client file, <head> waited for the
// layout's scripts while React was attaching to the page, and when they loaded late React threw the server HTML away (error #418).
export const THEME_KEY = "persoai-theme";

/** Inline in <head>: puts the saved theme on <html> before anything is drawn. Light unless dark was chosen. */
export const themeScript = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;
