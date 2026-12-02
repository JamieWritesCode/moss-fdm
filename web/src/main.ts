import { createApp } from "vue";

import App from "./app.vue";
import "./services/firebase.ts";
import "./styles/style.css";

/**
 * Starts the app. Everything runs in the browser: models never leave the user's computer.
 */
createApp(App).mount("#app");
