import { useSearchParams } from "react-router";
import ExecutiveReportingStudio from "../components/ExecutiveReportingStudio";
import { useAuth } from "../context/AuthContext";

export default function BusinessReportsPage() {
  const { user, branchId, branchCode } = useAuth();
  const [params] = useSearchParams();
  const storeCode = branchCode || user?.branch_code ||
    user?.selected_branch?.branch_code || user?.selected_branch?.code || "STORE";
  return (
    <div style={{width:"100%",minWidth:0,padding:"clamp(8px, 2vw, 20px)",boxSizing:"border-box"}}>
      <ExecutiveReportingStudio context="reports" storeCode={storeCode} storeKey={branchId}
        from={params.get("from") || ""} to={params.get("to") || ""} />
    </div>
  );
}
