export interface CliOptions {
  check: boolean;
  help: boolean;
  unknownArgs: string[];
}

export interface DirectoryDiff {
  equal: boolean;
  expectedCount: number;
  missing: string[];
  extra: string[];
  changed: string[];
}

export interface RunBuildOptions {
  check?: boolean;
  targetOutdir?: string;
}

export declare const ESBUILD_TARGET: readonly string[];
export declare function minifyLitTemplates(source: string): string;
export declare function parseCliArgs(argv: readonly string[]): CliOptions;
export declare function compareDirectories(expectedDir: string, actualDir: string): DirectoryDiff;
export declare function runBuild(options?: RunBuildOptions): Promise<boolean>;
