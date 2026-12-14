-- RLS on public.maps already limits rows to the caller's own maps, so the owner check
-- does not need elevated rights. Running as invoker removes the SECURITY DEFINER RPC exposure.
alter function public.is_map_owner(uuid) security invoker;
