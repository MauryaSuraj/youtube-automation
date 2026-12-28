import { ConflictException } from '@nestjs/common';
import { Prisma, WorkflowStageName, WorkflowStatus } from '@prisma/client';

export interface WorkflowClaim {
  stageId: string;
  workflowId: string;
  attempt: number;
}

export interface WorkflowMediaClaim extends WorkflowClaim {
  stageName?: 'MEDIA' | 'CLIPS';
  scriptVersion: number;
  sceneRevision: string;
}

export async function lockWorkflowClaim(
  transaction: Prisma.TransactionClient, claim: WorkflowClaim, name: WorkflowStageName,
): Promise<void> {
  const locked = await transaction.productionWorkflow.updateMany({
    where: { id: claim.workflowId, status: 'ACTIVE', currentStage: name },
    data: { updatedAt: new Date() },
  });
  if (!locked.count) throw new ConflictException('Workflow changed during stage execution');
  const active = await transaction.productionWorkflowStage.findFirst({
    where: { id: claim.stageId, workflowId: claim.workflowId, name, status: 'RUNNING', attempts: claim.attempt },
    select: { id: true },
  });
  if (!active) throw new ConflictException('Workflow stage is no longer active');
}

export async function completeWorkflowStage(
  transaction: Prisma.TransactionClient,
  claim: WorkflowClaim,
  name: WorkflowStageName,
  output: Prisma.InputJsonObject,
  next: { status: WorkflowStatus; stage: string; message: string },
): Promise<void> {
  await lockWorkflowClaim(transaction, claim, name);
  const completed = await transaction.productionWorkflowStage.updateMany({
    where: { id: claim.stageId, workflowId: claim.workflowId, name, status: 'RUNNING', attempts: claim.attempt },
    data: { status: 'COMPLETED', progress: 100, output, completedAt: new Date(), errorMessage: null },
  });
  if (!completed.count) throw new ConflictException('Workflow stage is no longer active');
  const workflow = await transaction.productionWorkflow.updateMany({
    where: { id: claim.workflowId, status: 'ACTIVE', currentStage: name },
    data: { status: next.status, currentStage: next.stage, message: next.message },
  });
  if (!workflow.count) throw new ConflictException('Workflow changed during stage execution');
}
