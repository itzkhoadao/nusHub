import express from "express";
import { z } from "zod";
import { requestRecovery, resetPassword, type RecoveryDelivery } from "../auth/passwordRecovery";

export function createRecoveryRouter(deliver?:RecoveryDelivery){
  const router=express.Router();
  router.post("/forgot-password",async(req,res,next)=>{
    const input=z.object({email:z.string().email().max(254)}).strict().safeParse(req.body);
    if(!input.success){res.status(400).json({error:"Invalid email"});return;}
    if(!deliver){res.status(503).json({error:"Password recovery is temporarily unavailable"});return;}
    try{
      await requestRecovery(input.data.email, async (email,token)=>{
        try{await deliver(email,token);}catch{console.error("Recovery delivery failed");}
      });
      res.status(202).json({message:"If the account is eligible, a recovery link will be sent."});
    }catch(error){next(error);}
  });
  router.post("/reset-password",async(req,res,next)=>{
    const input=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),password:z.string().min(12).max(72).refine(s=>Buffer.byteLength(s)<=72)}).strict().safeParse(req.body);
    if(!input.success){res.status(400).json({error:"Invalid recovery link or password"});return;}
    try{
      if(!await resetPassword(input.data.token,input.data.password)){res.status(400).json({error:"Invalid or expired recovery link"});return;}
      res.status(204).end();
    }catch(error){next(error);}
  });
  return router;
}
