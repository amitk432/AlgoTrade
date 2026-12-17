import { type APIResponse } from "@playwright/test";
import { ApiClient } from "./apiClient";
import {
  AuthTokenResponseSchema,
  ProvidersResponseSchema,
  SessionResponseSchema,
  SignupResponseSchema,
} from "../schemas/apiSchemas";

export class AuthClient {
  constructor(private readonly api: ApiClient) {}

  async session(): Promise<ReturnType<typeof SessionResponseSchema.parse>> {
    const res = await this.api.get("/api/auth/session");
    return this.api.parse(res, SessionResponseSchema, 200);
  }

  async rawSession(): Promise<APIResponse> {
    return this.api.get("/api/auth/session");
  }

  async providers(): Promise<ReturnType<typeof ProvidersResponseSchema.parse>> {
    const res = await this.api.get("/api/auth/providers");
    return this.api.parse(res, ProvidersResponseSchema, 200);
  }

  async signup(name: string, email: string, password: string): Promise<APIResponse> {
    return this.api.request("POST", "/api/auth/signup", {
      data: { name, email, password },
      includeAuth: false,
    });
  }

  async signupValidated(name: string, email: string, password: string): Promise<ReturnType<typeof SignupResponseSchema.parse>> {
    const res = await this.signup(name, email, password);
    return this.api.parse(res, SignupResponseSchema, 201);
  }

  async verifyEmail(email: string, otp: string): Promise<APIResponse> {
    return this.api.request("POST", "/api/auth/verify-email", {
      data: { email, otp },
      includeAuth: false,
    });
  }

  async loginRaw(email: string, password: string): Promise<APIResponse> {
    return this.api.request("POST", "/api/auth/login", {
      data: { email, password },
      includeAuth: false,
    });
  }

  async login(email: string, password: string): Promise<ReturnType<typeof AuthTokenResponseSchema.parse>> {
    const res = await this.loginRaw(email, password);
    const parsed = await this.api.parse(res, AuthTokenResponseSchema, 200);
    this.api.bearerToken = parsed.access_token;
    return parsed;
  }

  async forgotPassword(email: string): Promise<APIResponse> {
    return this.api.request("POST", "/api/auth/forgot-password", {
      data: { email },
      includeAuth: false,
    });
  }

  async resetPassword(email: string, otp: string, newPassword: string): Promise<APIResponse> {
    return this.api.request("POST", "/api/auth/reset-password", {
      data: { email, otp, new_password: newPassword },
      includeAuth: false,
    });
  }

  async logout(): Promise<APIResponse> {
    const res = await this.api.post("/api/auth/logout");
    if (res.status() === 200) this.api.bearerToken = null;
    return res;
  }
}
