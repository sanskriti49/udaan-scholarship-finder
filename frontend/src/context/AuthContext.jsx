import { useCallback, useState, useEffect } from "react";
import { loginUser, signupUser, googleAuth, getAccount, endThisSession } from "../services/authService";

import { AuthContext } from "./authState.js";

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const storedUser = localStorage.getItem("user");
      return storedUser && localStorage.getItem("token") ? JSON.parse(storedUser) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const syncUser = () => {
      const storedUser = localStorage.getItem("user");
      if (storedUser && localStorage.getItem("token")) {
        try {
          setUser(JSON.parse(storedUser));
        } catch {
          setUser(null);
        }
      } else {
        setUser(null);
      }
      setLoading(false);
    };

    window.addEventListener("auth-changed", syncUser);
    const syncStorage = (event) => {
      if (event.key === "user" || event.key === "token" || event.key === null) syncUser();
    };
    window.addEventListener("storage", syncStorage);
    return () => {
      window.removeEventListener("auth-changed", syncUser);
      window.removeEventListener("storage", syncStorage);
    };
  }, []);

  /** Keeps a sign-in the server has just given us. Some answers carry only one of the two. */
  const adopt = useCallback(({ user, token }) => {
    if (token) localStorage.setItem("token", token);
    if (user) {
      localStorage.setItem("user", JSON.stringify(user));
      setUser(user);
    }
    return user;
  }, []);

  // Asks the server again only while something may have changed: an email not confirmed yet, or a sign-in from before that was recorded.
  const signedInAs = user?.id ?? user?._id, unsettled = Boolean(user) && user.emailVerified !== true;
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!unsettled || !token) return;
    getAccount().then((answer) => { if (answer?.user && localStorage.getItem("token") === token) adopt({ user: answer.user }); }).catch(() => {});
  }, [signedInAs, unsettled, adopt]);

  const login = async (credentials) => adopt(await loginUser(credentials));
  const signup = async (formData) => adopt(await signupUser(formData));
  const loginWithGoogle = async (credential) => adopt(await googleAuth(credential));

  /** Forgets the sign-in on this device only. */
  const forget = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
  }, []);
  const logout = async () => {
    endThisSession(localStorage.getItem("token"));
    forget();
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, login, signup, logout, loginWithGoogle, adopt, forget }}
    >
      {children}
    </AuthContext.Provider>
  );
};
