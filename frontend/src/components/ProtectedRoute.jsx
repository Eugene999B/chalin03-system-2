import {ChristmasLoading} from "./ChristmasExperience";
import {christmasSeason} from "../utils/christmasCarols";
import { Navigate, useLocation } from "react-router";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute({ children }) {
  const location = useLocation();
  const {
    isLoggedIn,
    user,
    branchId,
    workspaceCode,
    isSparePartsWorkspace,
    mustChangePassword,
    loading,
  } = useAuth();

  if (loading && christmasSeason()) return <ChristmasLoading message="Restoring your secure Chalin 03 session…"/>;
  if (loading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#eef2f7",
          color: "#17365d",
          textAlign: "center",
          fontWeight: 900,
        }}
      >
        <div>
          <div style={{ fontSize: "34px", marginBottom: "10px" }}>⏳</div>
          Restoring your secure Chalin 03 session...
        </div>
      </div>
    );
  }

  if (!isLoggedIn || !user) {
    return <Navigate to="/login" replace />;
  }

  if (!workspaceCode) {
    return <Navigate to="/login" replace />;
  }

  if (isSparePartsWorkspace && !branchId) {
    return <Navigate to="/login" replace />;
  }

  // Old password-required flags must not send a user to a retired form.
  // Keep the existing security gate for legacy sessions until they complete
  // passwordless account security rather than granting ordinary page access.
  if (mustChangePassword && location.pathname !== "/account-security") {
    return <Navigate to="/account-security" replace />;
  }

  return children;
}
