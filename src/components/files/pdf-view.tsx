let PdfView: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  PdfView = require('react-native-pdf').default;
} catch {
  PdfView = null;
}

export default PdfView;
