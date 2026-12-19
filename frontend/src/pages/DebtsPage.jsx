import { useEffect, useState } from "react";

import axiosClient from "../api/axiosClient";
import CustomerIdentityEditorPanel from "../components/CustomerIdentityEditorPanel";
import TopDebtDeskTools from "../components/TopDebtDeskTools";
import {Link} from "react-router";
import {useAuth} from "../context/AuthContext";
import DebtHistoryPanel from "../components/DebtHistoryPanel";
import LegacyDebtsPage from "./LegacyDebtsPage";

export default function DebtsPage() {
  const {user}=useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const [mergeEnabled, setMergeEnabled] = useState(true);

  useEffect(() => {
    let active = true;
    axiosClient.get("/debt-customers/feature-controls")
      .then((response) => { if (active) setMergeEnabled(response.data.controls?.customer_merge_enabled !== false); })
      .catch(() => { if (active) setMergeEnabled(true); });
    return () => { active = false; };
  }, []);

  function refreshDebtDesk() {
    setRefreshKey((current) => current + 1);
  }

  return (
    <div className="top-only-debt-desk">
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "0 0 12px" }}>
        <CustomerIdentityEditorPanel title="Edit Customer Details" />
      </div>
      {mergeEnabled ? null : <style>{`.top-debt-tools__actions button.is-primary{display:none!important;}`}</style>}
      {user?.role==="admin"&&<section style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",padding:16,border:"1px solid #8296a577",borderRadius:14,marginBottom:12}}><div style={{flex:"1 1 200px",minWidth:0}}><strong>Owner Debt</strong><p style={{margin:"5px 0 0"}}>Mr Charles Agyapong · Separate site accounts and financial analysis</p></div><Link to="/debts/owner" style={{display:"inline-block",padding:"11px 16px",borderRadius:9,background:"#155b76",color:"#fff",fontWeight:700,textDecoration:"none"}}>Open owner debt dashboard →</Link></section>}
      <DebtHistoryPanel key={user?.branch_id||user?.default_branch_id}/>
      <TopDebtDeskTools onDataChanged={refreshDebtDesk} />
      <LegacyDebtsPage key={refreshKey} />
    </div>
  );
}
