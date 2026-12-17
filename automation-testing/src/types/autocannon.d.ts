declare module "autocannon" {
  interface AutocannonOptions {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    duration?: number;
    connections?: number;
    pipelining?: number;
  }

  interface AutocannonResult {
    duration: number;
    connections: number;
    errors: number;
    non2xx: number;
    requests: {
      total: number;
      average: number;
    };
    latency: {
      p50?: number;
      p90?: number;
      p97_5?: number;
      p99?: number;
    };
  }

  function autocannon(opts: AutocannonOptions): Promise<AutocannonResult>;
  export = autocannon;
}
