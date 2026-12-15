import '../styles/globals.css';

const fontVariables = {
  '--font-manrope': 'Manrope, Arial, Helvetica, sans-serif',
  '--font-jetbrains-mono': 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace',
};

export default function App({ Component, pageProps }) {
  return (
    <div style={fontVariables}>
      <Component {...pageProps} />
    </div>
  );
}
