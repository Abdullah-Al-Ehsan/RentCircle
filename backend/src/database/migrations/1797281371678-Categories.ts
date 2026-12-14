import { MigrationInterface, QueryRunner } from "typeorm";

export class Categories1797281371678 implements MigrationInterface {



    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
      CREATE TABLE categories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        parent_id uuid REFERENCES categories(id) ON DELETE RESTRICT,
        name text NOT NULL,
        slug text NOT NULL,
        checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
        min_trust smallint NOT NULL DEFAULT 0,
        needs_approval boolean NOT NULL DEFAULT false,
        enabled boolean NOT NULL DEFAULT true,
        position integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT categories_slug_unique UNIQUE (slug),
        CONSTRAINT categories_slug_format_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
        CONSTRAINT categories_name_not_blank_check CHECK (length(btrim(name)) > 0),
        CONSTRAINT categories_min_trust_check CHECK (min_trust BETWEEN 0 AND 3),
        CONSTRAINT categories_checklist_array_check CHECK (jsonb_typeof(checklist) = 'array'),
        CONSTRAINT categories_not_own_parent_check CHECK (parent_id IS NULL OR parent_id <> id)
      )
    `);
        await queryRunner.query(`CREATE INDEX categories_parent_id_idx ON categories (parent_id)`);

        await queryRunner.query(`
      INSERT INTO categories (name, slug, position, min_trust, needs_approval, enabled, checklist) VALUES
      ('Cameras', 'cameras', 1, 0, false, true,
       '[{"key":"body_condition","label":"Body and screen condition"},{"key":"lens_condition","label":"Lens and glass free of scratches"},{"key":"battery","label":"Battery holds a charge"},{"key":"memory_slot","label":"Memory card slot works"},{"key":"accessories","label":"Charger, strap and cables included"}]'),
      ('Drones', 'drones', 2, 2, true, true,
       '[{"key":"battery_health","label":"Battery health and charge level"},{"key":"propellers","label":"Propellers undamaged"},{"key":"gimbal_camera","label":"Gimbal and camera work"},{"key":"controller","label":"Controller works and is paired"},{"key":"accessories","label":"Charger, cables and carry case included"}]'),
      ('Projectors', 'projectors', 3, 0, false, true,
       '[{"key":"picture","label":"Picture is bright and clear"},{"key":"ports","label":"HDMI and other ports work"},{"key":"remote","label":"Remote control works"},{"key":"cables","label":"Power and video cables included"}]'),
      ('Speakers and audio', 'speakers', 4, 0, false, true,
       '[{"key":"sound","label":"Sound is clear with no crackling"},{"key":"power","label":"Powers on and holds a charge"},{"key":"connections","label":"Bluetooth and cable inputs work"},{"key":"accessories","label":"Cables, microphones and stands included"}]'),
      ('Camping gear', 'camping-gear', 5, 0, false, true,
       '[{"key":"parts","label":"All poles, pegs and ropes present"},{"key":"fabric","label":"Fabric has no tears"},{"key":"zips","label":"Zips run smoothly"},{"key":"waterproofing","label":"No leaks when set up"},{"key":"bag","label":"Carry bag included"}]'),
      ('Event items', 'event-items', 6, 0, false, true,
       '[{"key":"quantity","label":"Quantity matches the listing"},{"key":"condition","label":"No breaks or damage"},{"key":"cleanliness","label":"Clean and ready to use"},{"key":"accessories","label":"Covers, cables and fittings included"}]'),
      ('Tools', 'tools', 7, 0, false, true,
       '[{"key":"working","label":"Powers on and runs smoothly"},{"key":"safety","label":"Guards and safety features in place"},{"key":"accessories","label":"Blades, bits and batteries included"},{"key":"condition","label":"No cracks or loose parts"}]'),
      ('Occasion wear', 'occasion-wear', 8, 0, false, true,
       '[{"key":"stains","label":"No stains or marks"},{"key":"seams","label":"Seams and zips intact"},{"key":"size","label":"Size matches the listing"},{"key":"pieces","label":"All pieces included"},{"key":"cleaning","label":"Cleaned before handover"}]'),
      ('Musical instruments', 'instruments', 9, 0, false, true,
       '[{"key":"playable","label":"Plays and sounds right"},{"key":"tuning","label":"Tuned and ready to play"},{"key":"case","label":"Case or bag included"},{"key":"accessories","label":"Strings, cables and stand included"}]'),
      ('Sports gear', 'sports-gear', 10, 0, false, true,
       '[{"key":"wear","label":"No cracks or heavy wear"},{"key":"safety","label":"Safety parts and straps work"},{"key":"size","label":"Size matches the listing"},{"key":"accessories","label":"Pump, bag and fittings included"}]'),
      ('Vehicles', 'vehicles', 11, 3, true, false,
       '[{"key":"exterior","label":"Body free of new dents"},{"key":"tyres","label":"Tyres in good condition"},{"key":"fuel","label":"Fuel or charge level recorded"},{"key":"documents","label":"Papers and keys handed over"}]')
    `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE categories`);
    }


}
