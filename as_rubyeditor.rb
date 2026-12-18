=begin

Copyright 2010-2026, Alexander C. Schreyer
All rights reserved

THIS SOFTWARE IS PROVIDED "AS IS" AND WITHOUT ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, WITHOUT LIMITATION, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS FOR A PARTICULAR PURPOSE.

License:        GPL v3 (https://www.gnu.org/licenses/gpl-3.0.html)

Author:         Alexander Schreyer, www.alexschreyer.net, mail@alexschreyer.net
Website:        https://alexschreyer.net/projects/sketchup-ruby-code-editor/

Name:           Ruby Code Editor
Version:        5.0
Date:           12/18/2026
Compatibility:  SketchUp 2017 and newer

Description:    Adds a Ruby Code Editor to the SketchUp Extensions (Plugins) menu.
                This code editor allows writing and modifying Ruby (and other) scripts
                within SketchUp. These scripts can be used to create geometry, add
                functionality, or manage data within the SketchUp 3D modeling environment.

Usage:          Click the Extensions > Ruby Code Editor menu item or toolbar button.

History:        1.0 (2/3/2010):
                  - First version
                1.1 (2/22/2010):
                  - Changed WebDialog internal name for compatibility
                  - Fixed save filename preselect problem and improved execution/error catching
                  - Added cookie-based preferences and changeable UI
                1.2 (4/13/2010):
                  - Added object/attribute explorer, Ruby console button, update checking
                2.0 (4/12/2011):
                  - Switched editor to CodeMirror with SketchUp class highlighting
                  - Added toolbar item and code printing
                3.0 (3/4/2013):
                  - Updated CodeMirror, separated light/dark themes, added SU method highlighting
                3.2 (4/25/2013):
                  - Reorganized files and folders
                4.0 (7/10/2017):
                  - Updated CodeMirror, new menu/tab UI, top-level eval binding, MRU, find/replace
                4.2 (9/5/2019):
                  - Fixed .to_l nil comparison issue, added $LOAD_PATH inclusion at execution
                4.3 (5/7/2020):
                  - Working dir updates on load/save, external file runner, error line numbers
                5.0 (12/18/2026):
                  - Replaced jQuery UI with locally bundled Bootstrap 5, Trimble Modus, and Bootstrap Icons
                  - Migrated UI::WebDialog to UI::HtmlDialog (SketchUp 2017+) and updated to modern coding standards
                  - Added multi-file tab support with independent undo/redo history, unsaved-change indicators, and right-aligned borderless new-tab button
                  - Added collapsible, resizable Output Console capturing $stdout, $stderr, return values, and selection/attribute inspection
                  - Added slide-in, full-height, resizable AI Coding Helper split pane with BYOK OpenAI-compatible chat, CodeMirror-formatted snippets, Explain/Refactor quick actions, and cursor insertion
                  - Added responsive action bar above console (icon-only fallback on narrow widths), unified UI font sizing, normal-width native scrollbars, and system-native UI/code fonts (9pt default)
                  - Exposed expanded CodeMirror preferences and all standard CodeMirror 5 editor themes (loaded dynamically)
                  - Persisted settings and MRU list (Base64-encoded for reliable SketchUp defaults storage) with Reset Extension Settings option
                  - Updated app icons in standard SketchUp formats (SVG, PDF, and 16/24/128px transparent PNGs)
                  - Moved menu to Extensions (Plugins) and added Support this Extension and SketchUp API Documentation links
                  - Loaded full license text dynamically from license.txt in the About dialog and ensured safe UTF-8 file reading
                  - Refreshed SketchUp Ruby API syntax highlighting and autocomplete keywords
                  - Removed Reference Browser, legacy snippets folder, and insert-snippet dropdown

=================================================================

This plugin was originally based on Jim Foltz's Web Console:
Copyright (C) 2006 jim.foltz@gmail.com

=================================================================

This plugin uses CodeMirror 5.27.4 (http://codemirror.net/),
Bootstrap 5.3.9 (https://getbootstrap.com/),
Trimble Modus Bootstrap 2.3.2 (https://modus-bootstrap.trimble.com/),
and Bootstrap Icons 1.13.2 (https://icons.getbootstrap.com/)
under the MIT License.

=end


# ========================


require 'sketchup.rb'
require 'extensions.rb'


# ========================


module AS_Extensions

  module AS_RubyEditor

    @extversion = '5.0'
    @exttitle   = 'Ruby Code Editor'
    @extname    = 'as_rubyeditor'
    @extdir     = __dir__.dup
    @extdir.force_encoding('UTF-8') if @extdir.respond_to?(:force_encoding)

    ext_description = 'This code editor simplifies writing and modifying Ruby ' \
      '(and other) scripts within SketchUp. These scripts can be used to ' \
      'create geometry, add functionality, or work with data within the ' \
      'SketchUp 3D modeling environment.'

    loader = File.join(@extdir, @extname, @extname)

    extension             = SketchupExtension.new(@exttitle, loader)
    extension.copyright   = "Copyright 2010-#{Time.now.year} Alexander C. Schreyer"
    extension.creator     = 'Alexander C. Schreyer, www.alexschreyer.net'
    extension.version     = @extversion
    extension.description = ext_description

    Sketchup.register_extension(extension, true)

  end # module AS_RubyEditor

end # module AS_Extensions


# ========================
