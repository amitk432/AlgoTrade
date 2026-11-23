import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  timeout: 15000,
});
api.interceptors.request.use((config) => {
  config.headers.Authorization =
    "Bearer " + (sessionStorage.getItem("operator") ?? "");
  return config;
});
