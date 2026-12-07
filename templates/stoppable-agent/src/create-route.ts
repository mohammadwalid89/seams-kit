export async function createCycleResponse(
    id: string,
    create: () => Promise<{ block?: { blocked_until: number }; duplicate?: boolean; outsideKey?: string }>,
    start: (outsideKey: string) => Promise<{ terminate(): Promise<void> }>,
    allowed: () => Promise<boolean>
): Promise<Response> {
    let result;
    try {
        result = await create();
    } catch (error) {
        const reason = error instanceof Error && /Exceeded allowed volume of requests in Durable Objects free tier/.test(error.message)
            ? 'durable_object_free_tier_exhausted' : 'create_unavailable';
        return Response.json({ error: 'service_unavailable', reason }, { status: 503 });
    }
    if (result.block) return Response.json({ block: result.block }, { status: 409 });
    if (result.duplicate) return Response.json({ error: 'duplicate' }, { status: 409 });
    let workflow;
    try {
        workflow = await start(result.outsideKey!);
    } catch {
        return Response.json({ error: 'service_unavailable', reason: 'workflow_unavailable' }, { status: 503 });
    }
    if (!await allowed()) {
        await workflow.terminate();
        return Response.json({ error: 'fenced' }, { status: 409 });
    }
    return Response.json({ cycle_id: id });
}
