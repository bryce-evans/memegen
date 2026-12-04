-- Keep saved text editable while removing the redundant installed font choice.
-- Storage bytes are immutable; this migration removes metadata, not provider files.
do $$
declare
  replacement uuid;
  retired uuid;
begin
  select id into replacement from assets
    where kind = 'font' and filename = 'NotoSans-Bold.ttf'
    order by created_at, id limit 1;

  for retired in select id from assets
    where kind = 'font' and filename = 'NotoSansHebrew-Bold.ttf'
  loop
    if replacement is null then
      raise exception 'Cannot retire Noto Sans Hebrew Bold without installed Noto Sans Bold';
    end if;

    update templates set default_layers = (
      select jsonb_agg(case
        when layer->>'type' = 'text' and layer->>'fontAssetId' = retired::text
          then jsonb_set(layer, '{fontAssetId}', to_jsonb(replacement::text))
        else layer end order by ordinal)
      from jsonb_array_elements(default_layers) with ordinality as items(layer, ordinal)
    ) where id in (select template_id from template_asset_references where asset_id = retired);

    update memes set layers = (
      select jsonb_agg(case
        when layer->>'type' = 'text' and layer->>'fontAssetId' = retired::text
          then jsonb_set(layer, '{fontAssetId}', to_jsonb(replacement::text))
        else layer end order by ordinal)
      from jsonb_array_elements(layers) with ordinality as items(layer, ordinal)
    ) where id in (select meme_id from meme_asset_references where asset_id = retired);

    -- Reference triggers run on the updates above; remaining references fail closed.
    delete from assets where id = retired;
  end loop;
end $$;

update assets set name = 'Titillium Web'
  where kind = 'font' and filename = 'TitilliumWeb-SemiBold.ttf'
    and name = 'Titillium Web SemiBold';
