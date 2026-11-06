declare module '@kishannareshpal/expo-pdf' {
  import * as React from 'react';
  import { ViewProps } from 'react-native';

  export type OnLoadCompleteEventPayload = {
    pageCount: number;
  };

  export type OnPageChangedEventPayload = {
    pageIndex: number;
    pageCount: number;
  };

  export type ErrorCode =
    | 'invalid_uri'
    | 'invalid_document'
    | 'password_required'
    | 'password_incorrect';

  export type OnErrorEventPayload = {
    code: ErrorCode;
    message: string;
  };

  export type ContentPadding = {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
  };

  export type FitMode = 'width' | 'height' | 'both';

  export type PdfViewProps = ViewProps & {
    uri: string;
    password?: string;
    pagingEnabled?: boolean;
    doubleTapToZoom?: boolean;
    horizontal?: boolean;
    pageGap?: number;
    contentPadding?: ContentPadding;
    fitMode?: FitMode;
    autoScale?: boolean;
    pageColorInverted?: boolean;
    onLoadComplete?: (params: OnLoadCompleteEventPayload) => void;
    onPageChanged?: (params: OnPageChangedEventPayload) => void;
    onError?: (params: OnErrorEventPayload) => void;
  };

  export const PdfView: React.ComponentType<PdfViewProps>;
  const ExpoPdf: {
    PdfView: React.ComponentType<PdfViewProps>;
  };
  export default ExpoPdf;
}
