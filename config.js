const currentUrl = new URL(window.location.href);
currentUrl.search = "";
currentUrl.hash = "";

export const config = {
  spotify: {
    enabled: true,
    clientId: "b233fd1ccecc45dfb6fdbef54dc29017",
    redirectUri: "https://trolleydogedl.github.io/musictransfer/",
    scopes: [
      "playlist-read-private",
      "playlist-read-collaborative",
      "playlist-modify-private",
      "playlist-modify-public",
      "user-read-private",
      "user-read-email"
    ]
  },
  youtube: {
    enabled: true,
    clientId: "825557283670-tord63qf1i844kc12i0ht604bpjilal1.apps.googleusercontent.com",
    apiKey: "AIzaSyBba3YmuhC41QC0thmsFxbjbvG0ttHYwLw",
    scopes: [
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/youtube"
    ]
  }
};
