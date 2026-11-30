import axios from "axios";

export function storedToken(): string {
  return (
    localStorage.getItem("auth_token") ||
    sessionStorage.getItem("auth_token") ||
    sessionStorage.getItem("operator") ||
    ""
  );
}

export function saveAuthToken(token: string, persist = true) {
  if (!token) {
    localStorage.removeItem("auth_token");
    sessionStorage.removeItem("auth_token");
    sessionStorage.removeItem("operator");
    return;
  }
  if (persist) {
    localStorage.setItem("auth_token", token);
    sessionStorage.removeItem("auth_token");
  } else {
    sessionStorage.setItem("auth_token", token);
    localStorage.removeItem("auth_token");
  }
}

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  timeout: 120000,
});

api.interceptors.request.use((config) => {
  const token = storedToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});
