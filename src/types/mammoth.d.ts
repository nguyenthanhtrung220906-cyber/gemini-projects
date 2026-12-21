declare module 'mammoth' {
  export interface MammothMessage {
    type: 'warning' | 'error';
    message: string;
  }

  export interface MammothResult {
    value: string;
    messages: MammothMessage[];
  }

  export interface MammothBrowserInput {
    arrayBuffer: ArrayBuffer;
  }

  export function convertToHtml(
    input: MammothBrowserInput,
    options?: { ignoreEmptyParagraphs?: boolean },
  ): Promise<MammothResult>;

  export function extractRawText(input: MammothBrowserInput): Promise<MammothResult>;

  const mammoth: {
    convertToHtml: typeof convertToHtml;
    extractRawText: typeof extractRawText;
  };
  export default mammoth;
}
