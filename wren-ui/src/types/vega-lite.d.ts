declare module 'vega-lite' {
  /**
   * Minimal typing shim for vega-lite.
   * The project only needs `compile()` for client-side chart rendering.
   */
  export function compile(spec: any, options?: any): any;
}
