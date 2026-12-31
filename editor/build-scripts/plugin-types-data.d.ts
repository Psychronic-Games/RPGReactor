/** The records of a project's data/ files. A plugin or RPG Reactor may keep more in one than is listed here. */
declare namespace RPG {
    interface Record_ { [key: string]: any }
    interface Meta { [tag: string]: string | true }
    interface AudioFile extends Record_ { name: string; volume: number; pitch: number; pan: number; pos?: number }
    interface Trait { code: number; dataId: number; value: number }
    interface Effect { code: number; dataId: number; value1: number; value2: number }
    interface Damage extends Record_ { type: number; elementId: number; formula: string; variance: number; critical: boolean }
    interface EventCommand { code: number; indent: number; parameters: any[] }
    interface MoveRoute { list: { code: number; parameters?: any[] }[]; repeat: boolean; skippable: boolean; wait: boolean }

    interface Named extends Record_ { id: number; name: string }
    interface Noted extends Named { note: string; meta: Meta }
    interface Actor extends Noted {
        nickname: string; profile: string; classId: number; initialLevel: number; maxLevel: number; equips: number[]; traits: Trait[];
        characterName: string; characterIndex: number; faceName: string; faceIndex: number; battlerName: string;
    }
    interface Class extends Noted { expParams: number[]; params: number[][]; learnings: { level: number; skillId: number; note: string }[]; traits: Trait[] }
    interface UsableItem extends Noted {
        description: string; iconIndex: number; animationId: number; damage: Damage; effects: Effect[]; hitType: number; occasion: number;
        repeats: number; scope: number; speed: number; successRate: number; tpGain: number;
    }
    interface Skill extends UsableItem { stypeId: number; mpCost: number; tpCost: number; message1: string; message2: string; requiredWtypeId1: number; requiredWtypeId2: number }
    interface Item extends UsableItem { itypeId: number; price: number; consumable: boolean }
    interface EquipItem extends Noted { description: string; iconIndex: number; etypeId: number; price: number; params: number[]; traits: Trait[] }
    interface Weapon extends EquipItem { wtypeId: number; animationId: number }
    interface Armor extends EquipItem { atypeId: number }
    interface Enemy extends Noted {
        battlerName: string; battlerHue: number; exp: number; gold: number; params: number[]; traits: Trait[];
        actions: { skillId: number; rating: number; conditionType: number; conditionParam1: number; conditionParam2: number }[];
        dropItems: { kind: number; dataId: number; denominator: number }[];
    }
    interface Troop extends Named {
        members: { enemyId: number; x: number; y: number; hidden: boolean }[];
        pages: { conditions: Record_; span: number; list: EventCommand[] }[];
    }
    interface State extends Noted {
        iconIndex: number; priority: number; restriction: number; traits: Trait[]; autoRemovalTiming: number; minTurns: number; maxTurns: number;
        message1: string; message2: string; message3: string; message4: string;
    }
    interface Animation extends Named {}
    interface Tileset extends Noted { mode: number; tilesetNames: string[]; flags: number[] }
    interface CommonEvent extends Named { trigger: number; switchId: number; list: EventCommand[] }
    interface MapInfo extends Named { parentId: number; order: number }
    interface EventPage extends Record_ { conditions: Record_; image: Record_; list: EventCommand[]; moveRoute: MoveRoute; moveType: number; moveSpeed: number; moveFrequency: number; priorityType: number; trigger: number }
    interface Event extends Noted { x: number; y: number; pages: EventPage[] }
    interface Map extends Record_ {
        width: number; height: number; tilesetId: number; displayName: string; note: string; meta: Meta; data: number[]; events: (Event | null)[];
        bgm: AudioFile; bgs: AudioFile; autoplayBgm: boolean; autoplayBgs: boolean; scrollType: number; parallaxName: string;
        encounterList: { troopId: number; weight: number; regionSet: number[] }[]; encounterStep: number; disableDashing: boolean;
    }
    interface System extends Record_ {
        gameTitle: string; currencyUnit: string; switches: string[]; variables: string[]; elements: string[]; skillTypes: string[];
        weaponTypes: string[]; armorTypes: string[]; equipTypes: string[]; partyMembers: number[]; startMapId: number; startX: number; startY: number;
    }
}

/** The database, loaded before the title screen. The first entry of each list is null. */
declare var $dataActors: RPG.Actor[];
declare var $dataClasses: RPG.Class[];
declare var $dataSkills: RPG.Skill[];
declare var $dataItems: RPG.Item[];
declare var $dataWeapons: RPG.Weapon[];
declare var $dataArmors: RPG.Armor[];
declare var $dataEnemies: RPG.Enemy[];
declare var $dataTroops: RPG.Troop[];
declare var $dataStates: RPG.State[];
declare var $dataAnimations: RPG.Animation[];
declare var $dataTilesets: RPG.Tileset[];
declare var $dataCommonEvents: RPG.CommonEvent[];
declare var $dataMapInfos: RPG.MapInfo[];
declare var $dataSystem: RPG.System;
/** The current map's file, once a map has loaded. */
declare var $dataMap: RPG.Map;

/** What the runtime adds to JavaScript's own objects. */
interface Array<T> { clone(): T[]; contains(element: T): boolean; equals(array: any[]): boolean; remove(element: T): T[] }
interface String { contains(string: string): boolean; format(...args: any[]): string; padZero(length: number): string }
interface Number { clamp(min: number, max: number): number; mod(n: number): number; padZero(length: number): string }
interface Math { randomInt(max: number): number }
