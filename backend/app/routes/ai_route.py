from fastapi import APIRouter, HTTPException, Query

from app.core.security import Account
from app.schemas.ai_schemas import AiAdviseRequest
from app.services.nvidia_nim import (
    advise_module,
    list_nim_models,
    resolve_user_nim_credentials,
)

router = APIRouter(prefix="/ai")


@router.get("/models")
async def get_models(account: Account, refresh: bool = Query(default=False)):
    api_key, selected_model = resolve_user_nim_credentials(account)
    catalog = await list_nim_models(api_key, refresh=refresh)
    catalog["configured"] = bool(api_key)
    catalog["selected_model"] = selected_model
    return catalog


@router.post("/advise")
async def advise(payload: AiAdviseRequest, account: Account):
    api_key, saved_model = resolve_user_nim_credentials(account)
    if not api_key:
        raise HTTPException(
            400,
            "Configure your NVIDIA NIM API key in Profile & Keys to use AI suggestions.",
        )
    model = (payload.model or saved_model).strip()
    return await advise_module(
        api_key=api_key,
        model=model,
        module=payload.module,
        context=payload.context,
        question=payload.question,
    )
