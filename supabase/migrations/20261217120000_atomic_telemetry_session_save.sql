CREATE OR REPLACE FUNCTION public.merge_telemetry_lap_history(existing_laps jsonb, incoming_laps jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  WITH expanded AS (
    SELECT
      CASE
        WHEN jsonb_typeof(lap) = 'object' AND lap ? 'lap' THEN 'lap:' || (lap->>'lap')
        ELSE 'old:' || ordinal::text
      END AS merge_key,
      CASE
        WHEN (lap->>'lap') ~ '^[0-9]+$' THEN (lap->>'lap')::numeric
        ELSE NULL
      END AS lap_number,
      lap,
      0 AS source
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(existing_laps) = 'array' THEN existing_laps ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS old_laps(lap, ordinal)
    UNION ALL
    SELECT
      CASE
        WHEN jsonb_typeof(lap) = 'object' AND lap ? 'lap' THEN 'lap:' || (lap->>'lap')
        ELSE 'new:' || ordinal::text
      END AS merge_key,
      CASE
        WHEN (lap->>'lap') ~ '^[0-9]+$' THEN (lap->>'lap')::numeric
        ELSE NULL
      END AS lap_number,
      lap,
      1 AS source
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(incoming_laps) = 'array' THEN incoming_laps ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS new_laps(lap, ordinal)
  ),
  merged AS (
    SELECT
      merge_key,
      min(lap_number) AS lap_number,
      (jsonb_agg(lap) FILTER (WHERE source = 0))->0 AS old_lap,
      (jsonb_agg(lap) FILTER (WHERE source = 1))->0 AS new_lap
    FROM expanded
    GROUP BY merge_key
  )
  SELECT COALESCE(
    jsonb_agg(
      COALESCE(old_lap, '{}'::jsonb) || COALESCE(new_lap, '{}'::jsonb)
      ORDER BY lap_number NULLS LAST, merge_key
    ),
    '[]'::jsonb
  )
  FROM merged;
$$;

CREATE OR REPLACE FUNCTION public.merge_telemetry_driver_histories(
  existing_drivers jsonb,
  incoming_drivers jsonb
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  WITH expanded AS (
    SELECT
      CASE
        WHEN NULLIF(trim(driver->>'name'), '') IS NOT NULL
          THEN 'driver:' || lower(trim(driver->>'name'))
        ELSE 'old:' || ordinal::text
      END AS merge_key,
      driver,
      0 AS source
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(existing_drivers) = 'array' THEN existing_drivers ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS old_drivers(driver, ordinal)
    UNION ALL
    SELECT
      CASE
        WHEN NULLIF(trim(driver->>'name'), '') IS NOT NULL
          THEN 'driver:' || lower(trim(driver->>'name'))
        ELSE 'new:' || ordinal::text
      END AS merge_key,
      driver,
      1 AS source
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(incoming_drivers) = 'array' THEN incoming_drivers ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS new_drivers(driver, ordinal)
  ),
  merged AS (
    SELECT
      merge_key,
      (jsonb_agg(driver) FILTER (WHERE source = 0))->0 AS old_driver,
      (jsonb_agg(driver) FILTER (WHERE source = 1))->0 AS new_driver
    FROM expanded
    GROUP BY merge_key
  )
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN old_driver IS NOT NULL AND new_driver IS NOT NULL THEN
          (old_driver || new_driver) || jsonb_build_object(
            'lap_history',
            public.merge_telemetry_lap_history(old_driver->'lap_history', new_driver->'lap_history')
          )
        ELSE COALESCE(new_driver, old_driver)
      END
      ORDER BY merge_key
    ),
    '[]'::jsonb
  )
  FROM merged;
$$;

CREATE OR REPLACE FUNCTION public.save_telemetry_sessions(p_sessions jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session jsonb;
  v_row public.telemetry_sessions%ROWTYPE;
  v_existing public.telemetry_sessions%ROWTYPE;
  v_identity text;
  v_saved integer := 0;
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to save sessions.';
  END IF;
  IF jsonb_typeof(p_sessions) <> 'array' THEN
    RAISE EXCEPTION 'Session payload must be an array.';
  END IF;

  FOR v_session IN SELECT value FROM jsonb_array_elements(p_sessions)
  LOOP
    v_row := jsonb_populate_record(
      NULL::public.telemetry_sessions,
      v_session || jsonb_build_object(
        'lap_history',
        COALESCE(NULLIF(v_session->'lap_history', 'null'::jsonb), '[]'::jsonb),
        'other_driver_lap_histories',
        COALESCE(NULLIF(v_session->'other_driver_lap_histories', 'null'::jsonb), '[]'::jsonb)
      )
    );
    v_row.user_id := auth.uid();
    IF v_row.driver_name IS NULL OR v_row.track_name IS NULL OR v_row.category IS NULL OR v_row.season IS NULL THEN
      RAISE EXCEPTION 'Session identity fields are required.';
    END IF;

    v_identity := jsonb_build_array(
      v_row.user_id,
      v_row.career_slot,
      v_row.driver_name,
      v_row.track_name,
      v_row.season,
      v_row.category,
      COALESCE(NULLIF(v_row.session_type, ''), '')
    )::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_identity, 0));

    SELECT *
    INTO v_existing
    FROM public.telemetry_sessions
    WHERE user_id = v_row.user_id
      AND career_slot IS NOT DISTINCT FROM v_row.career_slot
      AND driver_name = v_row.driver_name
      AND track_name = v_row.track_name
      AND season = v_row.season
      AND category = v_row.category
      AND COALESCE(NULLIF(session_type, ''), '') = COALESCE(NULLIF(v_row.session_type, ''), '')
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_row := jsonb_populate_record(
        v_row,
        jsonb_build_object(
          'lap_history',
          public.merge_telemetry_lap_history(
            to_jsonb(v_existing.lap_history),
            to_jsonb(v_row.lap_history)
          ),
          'other_driver_lap_histories',
          public.merge_telemetry_driver_histories(
            v_existing.other_driver_lap_histories,
            v_row.other_driver_lap_histories
          )
        )
      );

      UPDATE public.telemetry_sessions
      SET driver_name = v_row.driver_name,
          track_name = v_row.track_name,
          session_date = v_row.session_date,
          starting_pos = v_row.starting_pos,
          finishing_pos = v_row.finishing_pos,
          lap_history = v_row.lap_history,
          category = v_row.category,
          session_type = v_row.session_type,
          season = v_row.season,
          starting_fuel = v_row.starting_fuel,
          stints = v_row.stints,
          results = v_row.results,
          race_story = v_row.race_story,
          other_driver_lap_histories = v_row.other_driver_lap_histories,
          career_slot = v_row.career_slot
      WHERE id = v_existing.id;
      v_updated := v_updated + 1;
    ELSE
      INSERT INTO public.telemetry_sessions (
        driver_name,
        track_name,
        session_date,
        starting_pos,
        finishing_pos,
        lap_history,
        category,
        session_type,
        season,
        starting_fuel,
        stints,
        results,
        race_story,
        other_driver_lap_histories,
        user_id,
        career_slot
      )
      VALUES (
        v_row.driver_name,
        v_row.track_name,
        v_row.session_date,
        v_row.starting_pos,
        v_row.finishing_pos,
        v_row.lap_history,
        v_row.category,
        v_row.session_type,
        v_row.season,
        v_row.starting_fuel,
        v_row.stints,
        v_row.results,
        v_row.race_story,
        v_row.other_driver_lap_histories,
        v_row.user_id,
        v_row.career_slot
      );
      v_saved := v_saved + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('saved', v_saved, 'updated', v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.merge_telemetry_lap_history(jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.merge_telemetry_driver_histories(jsonb, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_telemetry_sessions(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_telemetry_lap_history(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_telemetry_driver_histories(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_telemetry_sessions(jsonb) TO authenticated;
