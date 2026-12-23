// Google's sign-in script (287 KB), fetched only by the sign-in page and only when the server has Google sign-in on.
let loading: Promise<void> | undefined;

export function loadGoogleSignIn(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = undefined; // no internet: tried again the next time the page is opened
      script.remove();
      reject(new Error('Google sign-in did not load'));
    };
    document.body.appendChild(script);
  });
  return loading;
}
