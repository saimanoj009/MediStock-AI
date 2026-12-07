import json
import logging
from .config import settings

logger = logging.getLogger("medistock.assistant")


def _sanitize_facts(
    summary: dict,
    risks: list,
    transfers: list,
    procurement: list,
    expiry: list | None = None,
) -> dict:
    """Build a bounded, JSON-serializable payload from verified engine outputs."""
    return {
        "summary": dict(summary),
        "top_stockout_risks": [
            {
                "facility": str(r.get("facility", "")),
                "medicine": str(r.get("medicine", "")),
                "risk": str(r.get("risk", "")),
                "days_of_cover": r.get("days_of_cover"),
                "estimated_stockout_date": r.get("estimated_stockout_date"),
                "gap_units": r.get("gap_units"),
                "explanation": str(r.get("explanation", "")),
                "factors": r.get("factors", {}),
                "constraints": list(r.get("constraints", [])),
            }
            for r in risks[:5]
        ],
        "top_expiry_risks": [
            {
                "facility": str(e.get("facility", "")),
                "medicine": str(e.get("medicine", "")),
                "batch_code": str(e.get("batch_code", "")),
                "days_to_expiry": e.get("days_to_expiry"),
                "estimated_unused_units": e.get("estimated_unused_units"),
                "risk": str(e.get("risk", "")),
                "explanation": str(e.get("explanation", "")),
                "factors": e.get("factors", {}),
                "constraints": list(e.get("constraints", [])),
            }
            for e in (expiry or [])[:5]
        ],
        "transfer_proposals": [
            {
                "id": str(t.get("id", "")),
                "medicine": str(t.get("medicine", "")),
                "donor": str(t.get("donor", "")),
                "receiver": str(t.get("receiver", "")),
                "quantity": t.get("quantity"),
                "transit_days": t.get("transit_days"),
                "status": str(t.get("status", "proposed")),
                "explanation": str(t.get("explanation", t.get("rationale", ""))),
                "factors": t.get("factors", {}),
                "constraints": list(t.get("constraints", [])),
            }
            for t in transfers[:5]
        ],
        "procurement_actions": [
            {
                "facility": str(p.get("facility", "")),
                "medicine": str(p.get("medicine", "")),
                "recommended_quantity": p.get("recommended_quantity"),
                "forecast_horizon_days": p.get("forecast_horizon_days"),
                "explanation": str(p.get("explanation", p.get("reason", ""))),
                "factors": p.get("factors", {}),
                "constraints": list(p.get("constraints", [])),
            }
            for p in procurement[:5]
        ],
    }


def _build_deterministic_explanation(
    risks: list,
    transfers: list,
    procurement: list,
    expiry: list | None = None,
) -> str:
    high = [r for r in risks if r.get("risk") in ("critical", "high")]
    exp_list = expiry or []
    parts = [
        f"The deterministic analysis identified {len(high)} high-priority stockout risks, "
        f"{len(exp_list)} expiry-watch batches, {len(transfers)} feasible redistribution proposals, "
        f"and {len(procurement)} net procurement actions."
    ]
    if high:
        top = high[0]
        parts.append(
            f"Top stockout driver: {top['medicine']} at {top['facility']} "
            f"({top.get('days_of_cover')}d cover vs. {top.get('required_cover_days')}d required; "
            f"gap {top.get('gap_units')} units)."
        )
    if exp_list:
        top_exp = exp_list[0]
        parts.append(
            f"Top expiry risk: batch {top_exp['batch_code']} of {top_exp['medicine']} at "
            f"{top_exp['facility']} ({top_exp.get('days_to_expiry')}d left, "
            f"{top_exp.get('estimated_unused_units')} est. unused units)."
        )
    if transfers:
        top_tr = transfers[0]
        parts.append(
            f"Top transfer option: {top_tr['quantity']} units of {top_tr['medicine']} from "
            f"{top_tr['donor']} to {top_tr['receiver']} ({top_tr['transit_days']}d transit, "
            f"preserving donor safety stock of {top_tr.get('donor_safety_stock')} units)."
        )
    if procurement:
        top_pr = procurement[0]
        parts.append(
            f"Largest procurement need: {top_pr['recommended_quantity']} units of {top_pr['medicine']} "
            f"for {top_pr['facility']} over a {top_pr['forecast_horizon_days']}d horizon."
        )
    parts.append(
        "All transfer and purchase proposals require authorised human review and approval before execution."
    )
    return " ".join(parts)


_genai_client = None
_genai_client_key: str | None = None


def _get_genai_client(api_key: str):
    global _genai_client, _genai_client_key
    if _genai_client is None or _genai_client_key != api_key:
        from google import genai

        _genai_client = genai.Client(api_key=api_key)
        _genai_client_key = api_key
    return _genai_client


def explain_decisions(
    summary: dict,
    risks: list,
    transfers: list,
    procurement: list,
    expiry: list | None = None,
) -> dict:
    facts = _sanitize_facts(summary, risks, transfers, procurement, expiry)
    if settings.gemini_api_key:
        try:
            client = _get_genai_client(settings.gemini_api_key)
            serialized_facts = json.dumps(facts, separators=(",", ":"), ensure_ascii=True)
            prompt = (
                "You are a cautious healthcare inventory operations assistant. "
                "Explain the supplied synthetic inventory decision data in concise plain language. "
                "Cite specific facilities, medicines, quantities, and constraints from the JSON only. "
                "Do not invent quantities, facilities, dates, or actions. Do not provide clinical advice. "
                "State that transfer and purchase proposals require authorised human approval. "
                f"Verified data (JSON): {serialized_facts}"
            )
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=prompt,
            )
            if response and getattr(response, "text", None):
                return {
                    "mode": "gemini",
                    "explanation": response.text.strip(),
                    "verified_data": facts,
                }
            logger.warning("Gemini returned an empty response; falling back to rules-based summary.")
        except Exception:
            logger.warning("Gemini insight generation failed; using rules-based fallback.", exc_info=True)

    message = _build_deterministic_explanation(risks, transfers, procurement, expiry)
    return {"mode": "rules-based-fallback", "explanation": message, "verified_data": facts}
