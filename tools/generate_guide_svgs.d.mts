export interface CliOptions {
  check: boolean;
  help: boolean;
  unknownArgs: string[];
}

export interface OutputDirOptions {
  docsImagesDir?: string;
  guideDir?: string;
}

export interface PlannedSvgEntry {
  targetPath: string;
  filename: string;
  svg: string;
  kind: "guide" | "readme";
}

export interface PlannedSvgOutputs {
  guideOutputs: Array<[string, string]>;
  readmeOutputs: Array<[string, string]>;
  entries: PlannedSvgEntry[];
}

export interface CheckWriteOptions extends OutputDirOptions {
  displayRoot?: string;
  outputs?: PlannedSvgOutputs;
}

export interface RunGeneratorOptions extends OutputDirOptions {
  check?: boolean;
  displayRoot?: string;
  log?: (message: string) => void;
  error?: (message: string) => void;
}

export interface SvgRunResult {
  ok: boolean;
  errors: string[];
  guideCount: number;
  readmeCount: number;
}

export declare function parseNumericRange(rangeStr: string | number): [number, number];
export declare function escXml(str: unknown): string;
export declare function extractInner(svgMarkup: string): string;
export declare function buildHowItWorks(theme: "light" | "dark"): string;
export declare function validateSvgMarkup(svg: string, label?: string): void;
export declare function buildGuideOutputs(): Array<[string, string]>;
export declare function buildExpectedOutputs(options?: OutputDirOptions): PlannedSvgOutputs;
export declare function writeFileAtomically(targetPath: string, content: string): void;
export declare function checkGeneratedSvgs(options?: CheckWriteOptions): SvgRunResult;
export declare function writeGeneratedSvgs(options?: CheckWriteOptions): SvgRunResult;
export declare function parseCliArgs(argv: readonly string[]): CliOptions;
export declare function runGuideSvgGenerator(options?: RunGeneratorOptions): SvgRunResult;
