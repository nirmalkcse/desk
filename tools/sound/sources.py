"""Every real recording Desk's sound is cut from (Sonniss #GameAudioGDC 2024 unless noted). Paths are inside the
libraries named by DESK_SOUND_LIBS. None of these files is shipped: only the finished, edited sounds are."""
from lib import L

S = dict(
    # wood, board games, desks
    CHESS=L("UberDuo - Game Night Audio Props/GAMEBoard_Chess, Contact, King Takes_UberDuo_Game.wav"),
    SCRABBLE=L("UberDuo - Game Night Audio Props/GAMEBoard_Scrabble, Shotgun, Tiles, Drop_UberDuo_Game.wav"),
    PAWNS=L("UberDuo - Game Night Audio Props/GAMEBoard_Kid's Board Game, Shotgun, Pawns_UberDuo_Game_05.wav"),
    DICE=L("UberDuo - Game Night Audio Props/GAMEBoard_Dice, Contact, Die, Roll, On Table_UberDuo_Game.wav"),
    WOODDROP=L("InMotionAudio - Wood/WOODImpt_Drops20_InMotionAudio_Wood.wav"),
    WOODMOVE=L("InMotionAudio - Wood/WOODMvmt_FoleyMovement01_InMotionAudio_Wood.wav"),
    DESK=L("UberDuo - The School Audio Playset/Desk, Move, Scrape, Fast.wav"),
    WOODBOX=L("Sonic Bat - Videogame Foley Essentials Vol. II/SBvfe2_Shaking Small Wooden Box 030.wav"),
    # doors
    DOORHITS=L("Rogue Waves - Creaking Door/DOORCreak_Wooden Door, Door Slams, Impacts, 3_RogueWaves_CreakingDoor.wav"),
    DOOROPEN=L("Rogue Waves - Creaking Door/DOORCreak_Wooden Door, Opening and Closing 09_RogueWaves_CreakingDoor.wav"),
    CLASSDOOR=L("UberDuo - The School Audio Playset/Door, heavy, classroom, open.wav"),
    # paper, pen, fabric
    PAGE=L("Mechanical Wave - Cardboard and Paper/PAPRHndl_Large Book Squeak Page Turn_ 01_MWSFX_CDAP.wav"),
    CRUMPLE=L("Mechanical Wave - Cardboard and Paper/PAPRHndl_Paper Sheet Crumple_ 04_MWSFX_CDAP.wav"),
    BOX=L("Mechanical Wave - Cardboard and Paper/OBJPack_Big Cardboard Box Impact_ 02_MWSFX_CDAP.wav"),
    BOXSLIDE=L("Mechanical Wave - Cardboard and Paper/OBJPack_Big Cardboard Box Slide_ 04_MWSFX_CDAP.wav"),
    MARKER=L("UberDuo - The School Audio Playset/Whiteboard, marker, write, cursive.wav"),
    NEO=L("TheWorkRoom Audio Post - Neoprene - Dry - Wetsuit/NEO028.wav"),
    HAND=L("Pole Position - The Vehicle Doors and More Library/Mercedes AMG GTR - VAR SFX - Hand Movement on Steering Wheel - XY - RSM191.wav"),
    # switches, buttons, mechanisms
    BUTTON=L("BluezoneCorp - Retrofuturistic Computer/Bluezone_BC0304_retrofuturistic_computer_button_013.wav"),
    LEVER=L("BluezoneCorp - Industrial Lever Switch/Bluezone_BC0302_industrial_lever_switch_014.wav"),
    LEVER2=L("BluezoneCorp - Industrial Lever Switch/Bluezone_BC0302_industrial_lever_switch_039.wav"),
    LEVERS=L("BluezoneCorp - Industrial Lever Switch/Bluezone_BC0302_industrial_lever_switch_small_003.wav"),
    DRYERSW=L("InMotionAudio - Broken Hair Dryer/OBJMisc_HairDryerSwitch36_InMotionAudio_BrokenHairDryer.wav"),
    GEARS=L("BluezoneCorp - Tiny Gears - Small Mechanism/Bluezone_BC0301_tiny_gears_small_mechanism_click_003.wav"),
    CLOCK=L("Sonic Bat - Antique Clock Mechanism/SBacm_Mechanism Handling 008.wav"),
    CLOCKMECH=L("Sonic Bat - Antique Clock Mechanism/SBacm_Mechanism 003.wav"),
    PUMP=L("UberDuo - The Bathroom Audio Playset/OBJCont_Hair Care, Curl Cream, Dispenser, Pump_UberDuo_BATH.wav"),
    TIN=L("Rogue Waves - Kawaii UI/OBJCont_Coffee Tin Lid Open 3_RogueWaves_KawaiiUI.wav"),
    # ceramic, glass, metal, water
    CUP=L("UberDuo - The Kitchen Sink Audio Playset/FOODKware_Kitchen, Sink, Cup, Wash, Glass Brush_UberDuo_SINK.wav"),
    PLATES=L("UberDuo - The Kitchen Sink Audio Playset/FOODKware_Kitchen, Sink, Plates Stack In Drainer_UberDuo_SINK.wav"),
    RINSE=L("UberDuo - The Kitchen Sink Audio Playset/FOODKware_Kitchen, Sink, Glass, Rinse_UberDuo_SINK.wav"),
    GLASS=L("Sonic Bat - Videogame Foley Essentials Vol. II/SBvfe2_Glass 114.wav"),
    BELL=L("Mechanical Wave - Sound Effects Collection/BELLHand_Metallic Bell_ 22_MWSFX_SEC.wav"),
    IRON=L("Pole Position - The Metal Hit Sweeteners Library/Iron - Thick - HIT - Hammer.wav"),
    SPADE=L("Pole Position - The Metal Hit Sweeteners Library/Spade - HIT - Drumstick - Ring - Mute.wav"),
    DRIP=L("InMotionAudio - Cave Design/WATRDrip_SingleDrip03_InMotionAudio_CaveDesign.wav"),
    DRIP2=L("InMotionAudio - Cave Design/WATRDrip_SingleDripDesign05_InMotionAudio_CaveDesign.wav"),
    STONE=L("BluezoneCorp - Stone Impact/Bluezone_BC0297_stone_impact_041.wav"),
    # weight
    PIPE=L("Pole Position - The Plastic Textures Library/Flexible Sewer Pipe Big - Broken - DROP - Thump - Mono.wav"),
    RAILS=L("The Soundcatcher - Seismic Activities/Metal_Rails_Pack_Rumble_Rattle_Shake_Vibrate_Debris_Mkh8040_Seismic_Activities_03.Wav"),
    WOODSTOVE=L("UberDuo - The Wood Stove Audio Prop Set/DOORMetl_Woodstove, Door, Iron, Close_UberDuo_WOOD.wav"),
    AIR=L("Rescopic Sound - Distinct Whooshes/WHSH_Airy-Whoosh Wind Gust 11_RSCPC_DW.wav"),
    ROOMTONE=L("Systematic Sound - General Ambience Series - Quiet Rooms 01/AMBRoom_Quiet Room Flat C Livingroom 02_SYSO_SYSO0013.wav"),
)

def PIANO(note, vel):
    """Salamander Grand Piano V3 (Alexander Holm, CC BY 3.0): one note at one of 16 velocity layers."""
    return L(f"48khz24bit/{note}v{vel}.wav")
