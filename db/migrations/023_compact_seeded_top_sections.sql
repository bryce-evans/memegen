-- Ownership alone also includes deleted users' templates. Only explicit seed slugs
-- identify managed roots and checkout variations; legacy tag-only identities are left alone.
with compacted as (
  select t.id, jsonb_agg(case
    when layer->>'type' = 'text' and jsonb_typeof(layer->'topSection') = 'object'
      then layer || '{"fontSize":0.384,"align":"left","x":0.5,"y":0.5,"maxWidth":0.92,"maxHeight":1}'::jsonb
        || jsonb_build_object('topSection', layer->'topSection' || '{"height":0.12,"fontHeight":0.10}'::jsonb)
    else layer end order by ordinal) as layers
  from templates t
  cross join lateral jsonb_array_elements(t.default_layers) with ordinality as items(layer, ordinal)
  where t.owner_id = memegen_user_id()
    and (t.slug like 'jb/%' or t.slug like 'online/%')
  group by t.id
)
update templates t set default_layers = compacted.layers
from compacted
where t.id = compacted.id and t.default_layers is distinct from compacted.layers;
