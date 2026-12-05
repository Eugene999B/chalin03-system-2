import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import axiosClient from "../api/axiosClient";
import { useAuth } from "../context/AuthContext";
import { CustomerPortrait } from "../components/CustomerPortrait";
import "../styles/equipmentFinancePhaseOne.css";
import "../styles/equipmentFinanceSimplifiedWorkspace.css";
import "../styles/customerProfilePortrait.css";

const API = "/equipment-catalogue/sales/phase-one/customers";

const EMPTY_CUSTOMER = {
  customer_name: "",
  customer_type: "individual",
  phone: "",
  whatsapp_phone: "",
  email: "",
  address: "",
  gps_address: "",
  contact_person: "",
  risk_notes: "",
  is_active: true,
};

function money(value) {
  return `GHS ${Number(value || 0).toLocaleString("en-GH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function errorMessage(error, fallback) {
  return error?.response?.data?.message || error?.message || fallback;
}

function Field({ title, children, wide = false }) {
  return (
    <label className={`finance-simple__field ${wide ? "is-wide" : ""}`}>
      <span>{title}</span>
      {children}
    </label>
  );
}

export default function EquipmentFinanceCustomerCentrePage() {
  const { effectivePermissions = [], user } = useAuth();
  const role = String(user?.role || "").toLowerCase();
  const canManage =
    effectivePermissions.includes("fleet.assets.manage") ||
    ["admin", "administrator", "manager", "system_administrator", "super_admin"].includes(role);
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_CUSTOMER);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [formProblem, setFormProblem] = useState("");

  const load = useCallback(async (query = "", signal) => {
    setLoading(true);
    setProblem("");
    try {
      const response = await axiosClient.get(API, {
        params: { search: query || undefined },
        signal,
      });
      if (!signal?.aborted) setCustomers(response.data?.customers || []);
    } catch (error) {
      if (signal?.aborted || error?.code === "ERR_CANCELED") return;
      setProblem(errorMessage(error, "Could not load Finance customers."));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => { void load(search.trim(), controller.signal); },
      search.trim() ? 300 : 0
    );
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [load, search]);

  const visibleCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return customers;
    return customers.filter((customer) =>
      [
        customer.customer_name,
        customer.customer_code,
        customer.phone,
        customer.whatsapp_phone,
        customer.email,
        customer.address,
        customer.gps_address,
        customer.contact_person,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
  }, [customers, search]);

  function setValue(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function openCreate() {
    setSelectedCustomer(null);
    setEditing({ id: null });
    setForm({ ...EMPTY_CUSTOMER });
    setConfirmDuplicate(false);
    setFormProblem("");
    setProblem("");
  }

  function openEdit(customer) {
    setSelectedCustomer(null);
    setEditing(customer);
    setForm({
      ...EMPTY_CUSTOMER,
      customer_name: customer.customer_name || "",
      customer_type: customer.customer_type || "individual",
      phone: customer.phone || "",
      whatsapp_phone: customer.whatsapp_phone || "",
      email: customer.email || "",
      address: customer.address || "",
      gps_address: customer.gps_address || "",
      contact_person: customer.contact_person || "",
      risk_notes: customer.risk_notes || "",
      is_active: Boolean(customer.is_active),
    });
    setConfirmDuplicate(false);
    setFormProblem("");
    setProblem("");

  }

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormProblem("");
    setProblem("");
    setNotice("");
    try {
      const payload = { ...form, confirm_duplicate: confirmDuplicate };
      const response = editing?.id
        ? await axiosClient.put(`${API}/${editing.id}`, payload)
        : await axiosClient.post(API, payload);
      const savedCustomerName = String(response.data?.customer?.customer_name || form.customer_name || "").trim();
      const nextSearch = editing?.id ? search.trim() : savedCustomerName;
      setEditing(null);
      setForm(EMPTY_CUSTOMER);
      setNotice(response.data?.message || "Finance customer saved.");
      if (!editing?.id) setSearch(nextSearch);
      await load(nextSearch);
    } catch (error) {
      const duplicates = error?.response?.data?.duplicates || [];
      if (duplicates.length) {
        setConfirmDuplicate(false);
        setFormProblem(
          `${errorMessage(error, "A similar customer exists.")} Similar: ${duplicates
            .map((item) => `${item.customer_name} (${item.phone || "no phone"})`)
            .join(", ")}`
        );
      } else {
        setFormProblem(errorMessage(error, "Could not save the Finance customer."));
      }
    } finally {
      setSaving(false);
    }
  }

  const totalOutstanding = customers.reduce(
    (sum, customer) => sum + Number(customer.outstanding_balance || 0),
    0
  );

  return (
    <main className="finance-simple finance-simplified">
      <header className="finance-simple__hero">
        <div>
          <p>Search first, open one record</p>
          <h1>Finance Customer Centre</h1>
          <span>
            Find the customer you need, then open that profile. Full customer details stay hidden
            until a staff member deliberately selects the record.
          </span>
        </div>
        <div className="finance-simple__hero-actions">
          <Link className="finance-simple__button" to="/equipment-installment-finance/applications?stage=start">
            Start New Installment
          </Link>
          {canManage ? <button className="is-primary" type="button" onClick={openCreate}>+ Add Customer</button> : null}
        </div>
      </header>

      {problem ? <div className="finance-simple__notice is-error" role="alert">{problem}</div> : null}
      {notice ? <div className="finance-simple__notice" role="status">{notice}</div> : null}

      <section className="finance-simple__metrics">
        <article className="finance-simple__metric"><span>Active customers</span><strong>{customers.length}</strong></article>
        <article className="finance-simple__metric"><span>Credit applications</span><strong>{customers.reduce((sum, item) => sum + Number(item.finance_application_count || 0), 0)}</strong></article>
        <article className="finance-simple__metric"><span>Installment agreements</span><strong>{customers.reduce((sum, item) => sum + Number(item.finance_agreement_count || 0), 0)}</strong></article>
        <article className="finance-simple__metric"><span>Outstanding portfolio</span><strong>{money(totalOutstanding)}</strong></article>
      </section>

      <section className="finance-simple__section">
        <div className="finance-simple__toolbar">
          <div>
            <p className="finance-simple__eyebrow">Choose customer</p>
            <h2>{visibleCustomers.length} result(s)</h2>
          </div>
          <input
            aria-label="Search Finance customer register"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, phone, code, email or GPS address"
            autoComplete="off"
          />
        </div>

        <p className="finance-simple__muted">
          Search runs across the Finance customer register, not just the initially loaded records.
          Up to 250 matches are shown; refine your search if there are more.
        </p>
        {loading ? <div className="finance-simple__empty">Loading Finance customers…</div> : null}
        {!loading && !visibleCustomers.length ? <div className="finance-simple__empty">No matching customers. Add the first customer to begin.</div> : null}

        <div className="finance-simple__customer-grid">
          {visibleCustomers.map((customer) => (
            <article className="finance-simple__customer finance-simplified__customer-row" key={customer.id}>
              <div className="finance-simplified__customer-summary">
                <span className="finance-simple__pill">{customer.customer_code}</span>
                <h3>{customer.customer_name}</h3>
                <p>{customer.phone || "No phone recorded"}</p>
                <small>{customer.customer_type || "individual"}</small>
              </div>
              <div className="finance-simplified__customer-balance">
                <span>Outstanding balance</span>
                <strong>{money(customer.outstanding_balance)}</strong>
                <small>{customer.finance_agreement_count || 0} agreement(s)</small>
              </div>
              <div className="finance-simplified__customer-actions">
                <button className="is-primary" type="button" onClick={() => setSelectedCustomer(customer)}>
                  View Details
                </button>
                <Link className="finance-simple__button" to={`/equipment-installment-finance/applications?stage=start&customer=${customer.id}`}>
                  Start Installment
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      {selectedCustomer ? (
        <div className="finance-simple__dialog-backdrop" role="presentation" onMouseDown={() => setSelectedCustomer(null)}>
          <section className="finance-simple__dialog" role="dialog" aria-modal="true" aria-label="Finance customer details" onMouseDown={(event) => event.stopPropagation()}>
            <div className="finance-simple__section-header">
              <div><p className="finance-simple__eyebrow">Selected customer</p><h2>{selectedCustomer.customer_name}</h2><span className="finance-simple__muted">{selectedCustomer.customer_code} · {selectedCustomer.customer_type || "individual"}</span></div>
              <button type="button" onClick={() => setSelectedCustomer(null)}>Close</button>
            </div>
            <div className="finance-simple__summary">
              <article><span>Photo</span><strong><CustomerPortrait customerId={selectedCustomer.id} name={selectedCustomer.customer_name} size="medium" /></strong></article>
              <article><span>Phone</span><strong>{selectedCustomer.phone || "Not recorded"}</strong></article>
              <article><span>WhatsApp</span><strong>{selectedCustomer.whatsapp_phone || "Not recorded"}</strong></article>
              <article><span>Email</span><strong>{selectedCustomer.email || "Not recorded"}</strong></article>
              <article><span>GhanaPost GPS</span><strong>{selectedCustomer.gps_address || "Not recorded"}</strong></article>
              <article><span>Contact person</span><strong>{selectedCustomer.contact_person || "Not recorded"}</strong></article>
              <article><span>Applications</span><strong>{selectedCustomer.finance_application_count || 0}</strong></article>
              <article><span>Agreements</span><strong>{selectedCustomer.finance_agreement_count || 0}</strong></article>
              <article><span>Outstanding</span><strong>{money(selectedCustomer.outstanding_balance)}</strong></article>
            </div>
            <div className="finance-simple__section"><h3>Address</h3><p>{selectedCustomer.address || "No address recorded."}</p>{selectedCustomer.risk_notes ? <details><summary>Show internal risk / service note</summary><p>{selectedCustomer.risk_notes}</p></details> : null}</div>
            <div className="finance-simple__sticky-actions"><span>Actions apply only to this selected customer.</span><div>{canManage ? <button type="button" onClick={() => openEdit(selectedCustomer)}>Edit Customer</button> : null}<Link className="finance-simple__button is-primary" to={`/equipment-installment-finance/applications?stage=start&customer=${selectedCustomer.id}`}>Start Installment</Link></div></div>
          </section>
        </div>
      ) : null}

      {editing ? (
        <div className="finance-simple__dialog-backdrop" role="presentation" onMouseDown={() => !saving && setEditing(null)}>
          <section className="finance-simple__dialog" role="dialog" aria-modal="true" aria-label={editing.id ? "Edit Finance customer" : "Add Finance customer"} onMouseDown={(event) => event.stopPropagation()}>
            <div className="finance-simple__section-header">
              <div><p className="finance-simple__eyebrow">Customer profile</p><h2>{editing.id ? "Edit Customer" : "Add Customer"}</h2><span className="finance-simple__muted">Search and duplicate protection apply across the whole Equipment Business.</span></div>
              <button type="button" disabled={saving} onClick={() => setEditing(null)}>Close</button>
            </div>
            <form onSubmit={save}>
              {editing.id && <div className="customer-centre__photo-row customer-centre__portrait-reference">
                <CustomerPortrait customerId={editing.id} name={form.customer_name || "Customer"} size="small" />
                <div><strong>Customer identity photo</strong><p>Existing private case photo, if available. Add a new identity photo when starting an installment or from its private case documents.</p></div>
              </div>}
              {formProblem && <div className="finance-simple__notice is-error" role="alert">{formProblem}</div>}
              <div className="finance-simple__grid">
                <Field title="GhanaPost GPS address" wide><input value={form.gps_address} maxLength={20} placeholder="GA-123-4567" autoCapitalize="characters" onChange={event=>setValue("gps_address",event.target.value.toUpperCase())}/></Field>
                <Field title="Full name"><input value={form.customer_name} onChange={(event) => setValue("customer_name", event.target.value)} required /></Field>
                <Field title="Customer type"><select value={form.customer_type} onChange={(event) => setValue("customer_type", event.target.value)}><option value="individual">Individual</option><option value="company">Company</option><option value="contractor">Contractor</option><option value="government">Government</option></select></Field>
                <Field title="Phone"><input inputMode="tel" value={form.phone} onChange={(event) => setValue("phone", event.target.value)} required /></Field>
                <Field title="WhatsApp phone"><input inputMode="tel" value={form.whatsapp_phone} onChange={(event) => setValue("whatsapp_phone", event.target.value)} /></Field>
                <Field title="Email"><input type="email" value={form.email} onChange={(event) => setValue("email", event.target.value)} /></Field>
                <Field title="Contact person"><input value={form.contact_person} onChange={(event) => setValue("contact_person", event.target.value)} /></Field>
                <Field title="Address" wide><textarea value={form.address} onChange={(event) => setValue("address", event.target.value)} /></Field>
                <Field title="Internal risk / service note" wide><textarea value={form.risk_notes} onChange={(event) => setValue("risk_notes", event.target.value)} /></Field>
                <label className="finance-simple__check is-wide"><input type="checkbox" checked={confirmDuplicate} onChange={(event) => setConfirmDuplicate(event.target.checked)} /><span><strong>Confirm this is a different customer</strong><small>Use only after checking any similar name or phone warning.</small></span></label>
              </div>
              <div className="finance-simple__sticky-actions"><span>{editing.id ? "Updating existing profile" : "Creating reusable Finance profile"}</span><div><button type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button><button className="is-primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save Customer"}</button></div></div>
            </form>
          </section>
        </div>
      ) : null}
    </main>
  );
}
