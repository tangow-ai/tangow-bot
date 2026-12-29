const api = "http://127.0.0.1:3110";
const headers = { "Content-Type": "application/json", Origin: "tangow://" };
const login = http.post(`${api}/api/auth/sign-in/email`, {
  headers,
  body: JSON.stringify({ email: TANGOW_SCREENSHOT_EMAIL, password: TANGOW_SCREENSHOT_PASSWORD }),
});
if (!login.ok) throw new Error("Could not sign in to the screenshot fixture");

const result = http.post(`${api}/rpc/decision/connectProvider`, {
  headers: { ...headers, Authorization: `Bearer ${json(login.body).token}` },
  body: JSON.stringify({
    json: {
      provider: "openrouter",
      settings: { modelId: "typesafe/jev-1.13" },
      credentials: { apiKey: "test-key-not-real" },
    },
  }),
});
if (!result.ok) throw new Error("Could not configure the fixture decision model");
