import XCTest

@MainActor final class Writer: XCTestCase {
  let app = XCUIApplication()
  func shot(_ name: String) {
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  func testBotPage() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    let writer = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Writer'")).firstMatch
    XCTAssertTrue(writer.waitForExistence(timeout: 15))
    writer.tap()
    let title = app.navigationBars.buttons.matching(
      NSPredicate(format: "label BEGINSWITH 'Writer'")
    ).firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    title.tap()
    let digest = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Weekly digest'"))
      .firstMatch
    XCTAssertTrue(digest.waitForExistence(timeout: 6))
    let instructions = app.buttons["Write its first instructions"]
    XCTAssertTrue(instructions.waitForExistence(timeout: 5))
    shot("Activity")
    instructions.tap()
    XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
    app.buttons["Cancel"].firstMatch.tap()
    digest.tap()
    XCTAssertTrue(app.buttons["Close"].waitForExistence(timeout: 3))
    shot("Report")
    app.buttons["Close"].tap()
    app.buttons["Knowledge"].tap()
    let memory = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Writing style'"))
      .firstMatch
    XCTAssertTrue(memory.waitForExistence(timeout: 5))
    XCTAssertTrue(
      app.buttons.matching(NSPredicate(format: "label CONTAINS 'Team notes'")).firstMatch
        .waitForExistence(timeout: 4))
    shot("Knowledge")
    memory.tap()
    XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 3))
    XCTAssertEqual(
      app.textViews.firstMatch.value as? String, "Use short sentences and concrete examples.")
    shot("Memory")
    let editor = app.textViews.firstMatch
    editor.tap()
    editor.typeText("draft")
    for _ in 0..<2 {
      app.buttons["Save"].tap()
      XCTAssertTrue(
        app.staticTexts["Memory changed elsewhere. Your edits weren’t saved."].waitForExistence(
          timeout: 4))
      XCTAssertTrue((editor.value as? String)?.contains("draft") == true)
      editor.typeText("more")
    }
    app.buttons["Cancel"].tap()
    app.buttons["Discard"].tap()
    memory.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    XCTAssertEqual(editor.value as? String, "New note")
    editor.tap()
    editor.typeText("added")
    app.buttons["Save"].tap()
    XCTAssertTrue(editor.waitForNonExistence(timeout: 4))
    memory.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 4))
    XCTAssertTrue((editor.value as? String)?.contains("added") == true)
    app.buttons["Cancel"].tap()
    if !app.buttons["Drafts/"].isHittable { app.swipeUp() }
    app.buttons["Drafts/"].tap()
    let file = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Notes.txt'")).firstMatch
    XCTAssertTrue(file.waitForExistence(timeout: 3))
    shot("Folder")
    file.tap()
    XCTAssertTrue(
      app.textViews.matching(NSPredicate(format: "value CONTAINS 'interview outline'")).firstMatch
        .waitForExistence(timeout: 3))
    shot("File")
    for _ in 0..<2 { app.navigationBars.buttons.firstMatch.tap() }
    app.navigationBars.buttons.firstMatch.tap()
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Settings"].tap()
    signOut(app)
  }

  private func button(_ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
  }
  private func back() { app.navigationBars.buttons.firstMatch.tap() }

  private func pick(_ name: String) {
    let choice = app.buttons[name].firstMatch
    XCTAssertTrue(choice.wait(for: \.isHittable, toEqual: true, timeout: 5))
    choice.tap()
    // Settings can finish loading and move the menu during the tap.
    if !choice.waitForNonExistence(timeout: 2), choice.isHittable { choice.tap() }
    XCTAssertTrue(choice.waitForNonExistence(timeout: 5))
  }

  private func chooseAppearance(french: Bool) {
    button("Appearance").tap()
    pick(french ? "Dark" : "Light")
    if french {
      button("Language").tap()
      pick("Français")
    }
  }

  func testChannelAndReconnect() {
    continueAfterFailure = false
    app.launch()
    for french in [false, true] {
      signIn(app, password: "proposals")
      let settings = french ? "Réglages" : "Settings"
      let mode = french ? "dark" : "light"
      XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 12))
      app.buttons["Settings"].tap()
      chooseAppearance(french: french)
      let signout = app.buttons[french ? "Se déconnecter" : "Sign out"]
      for _ in 0..<5 where !signout.isHittable { app.swipeUp() }
      let footer = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[0-9.]+ [(][0-9]+[)]")).firstMatch
      XCTAssertTrue(footer.waitForExistence(timeout: 4))
      shot(mode + "-version")
      back()
      if app.navigationBars.buttons["Lab"].waitForExistence(timeout: 1) { app.swipeLeft() }
      XCTAssertTrue(button("Writer").waitForExistence(timeout: 10))
      button("Writer").tap()
      let approve = app.buttons[french ? "Créer le canal" : "Create channel"]
      XCTAssertTrue(approve.waitForExistence(timeout: 6))
      shot(mode + "-proposal")
      approve.tap()
      let reconnect = app.buttons[french ? "Reconnecter Mail" : "Reconnect Mail"]
      XCTAssertTrue(reconnect.waitForExistence(timeout: 6))
      let open = app.buttons[french ? "Ouvrir le canal" : "Open channel"]
      if !open.isHittable { app.swipeDown() }
      open.tap()
      let welcome = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Welcome aboard.'")).firstMatch
      XCTAssertTrue(welcome.waitForExistence(timeout: 5))
      shot(mode + "-channel")
      back()
      shot(mode + "-disconnected")
      reconnect.tap()
      XCTAssertTrue(app.navigationBars[french ? "Intégrations" : "Integrations"].waitForExistence(timeout: 6))
      XCTAssertTrue(button("Gmail").waitForExistence(timeout: 5))
      shot(mode + "-integrations")
      back()
      XCTAssertTrue(app.buttons[french ? "Réessayer" : "Try again"].waitForExistence(timeout: 5))
      shot(mode + "-created")
      open.tap()
      XCTAssertTrue(welcome.waitForExistence(timeout: 5))
      back()
      back()
      // The new channel is searchable before Home has listed it.
      app.bar.buttons[french ? "Rechercher" : "Search"].tap()
      let field = app.searchFields.firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.typeText("launch")
      let hit = button("Launch")
      XCTAssertTrue(hit.waitForExistence(timeout: 5))
      shot(mode + "-search")
      hit.tap()
      XCTAssertTrue(welcome.waitForExistence(timeout: 5))
      app.bar.buttons[french ? "Accueil" : "Home"].tap()
      if app.navigationBars.buttons["Lab"].waitForExistence(timeout: 1) { app.swipeLeft() }
      XCTAssertTrue(app.buttons[settings].waitForExistence(timeout: 5))
      app.buttons[settings].tap()
      if french {
        button("Apparence").tap()
        pick("Système")
        button("Langue").tap()
        pick("English")
      }
      signOut(app)
    }
  }

  func testSettings() {
    continueAfterFailure = false
    app.launch()
    signIn(app)
    for french in [false, true] {
      let settings = french ? "Réglages" : "Settings"
      let cancel = french ? "Annuler" : "Cancel"
      let done = french ? "Terminé" : "Done"
      let model = french ? "Modèle" : "Model"
      let appearance = french ? "Apparence" : "Appearance"
      func capture(_ name: String) { shot((french ? "dark-" : "light-") + name) }
      XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 15))
      app.buttons["Settings"].tap()
      chooseAppearance(french: french)
      let memories = button(french ? "Mémoire" : "Memory")
      if !memories.isHittable { app.swipeUp() }
      capture("account")
      memories.tap()
      let preferences = button("Preferences")
      XCTAssertTrue(preferences.waitForExistence(timeout: 5))
      let searchModel = button(french ? "Modèle de recherche" : "Search model")
      XCTAssertTrue(searchModel.waitForExistence(timeout: 5))
      let retry = button(french ? "Réessayer" : "Retry")
      XCTAssertTrue(retry.waitForExistence(timeout: 5))
      capture("failed-night")
      retry.tap()
      let review = app.switches.firstMatch
      let running = french ? "Révision en cours" : "Reviewing now"
      XCTAssertTrue(review.label.contains(running))
      let completed = french ? "Dernière révision" : "Last review"
      XCTAssertTrue(app.switches.matching(NSPredicate(format: "label CONTAINS %@", completed))
        .firstMatch.waitForExistence(timeout: 10))
      capture("memories")
      if !french {
        review.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        XCTAssertTrue(button("Apps,").waitForNonExistence(timeout: 5))
        review.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        XCTAssertTrue(button("Apps,").waitForExistence(timeout: 5))
      }
      button("Apps,").tap()
      let calendar = app.switches[french ? "Calendar, Studio, Personal" : "Calendar, Studio"].firstMatch
      XCTAssertTrue(calendar.waitForExistence(timeout: 5))
      capture(french ? "multiple-spaces" : "one-space")
      calendar.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
      if !french {
        let reload = button("Could not load · Retry")
        XCTAssertTrue(reload.waitForExistence(timeout: 5))
        XCTAssertFalse(calendar.exists)
        reload.tap()
        XCTAssertTrue(app.staticTexts["Could not save"].waitForExistence(timeout: 5))
        button("Retry").tap()
        XCTAssertTrue(app.staticTexts["Could not save"].waitForNonExistence(timeout: 5))
      }
      back()
      XCTAssertTrue(button(french ? "Apps, 2 sur 3" : "Apps, 1 of 2").waitForExistence(timeout: 5))
      let noticed = button(french ? "Repéré dans vos apps" : "Noticed in your apps")
      if !noticed.exists || !noticed.isHittable { app.swipeUp() }
      noticed.tap()
      let remove = button(french ? "Supprimer The studio" : "Delete The studio")
      app.swipeUp()
      XCTAssertTrue(remove.waitForExistence(timeout: 5))
      capture("findings")
      remove.tap()
      XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 3))
      app.alerts.buttons[french ? "Supprimer" : "Cancel"].tap()
      let origin = button("We review drafts")
      if !origin.exists || !origin.isHittable { app.swipeDown() }
      origin.tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Calendar, Mail,'"))
        .firstMatch.waitForExistence(timeout: 5))
      XCTAssertFalse(button(french ? "Ouvrir dans" : "Open in chat").exists)
      capture("app-origin")
      app.buttons[cancel].tap()
      if !button(model + ",").isHittable { app.swipeDown() }
      button(model + ",").tap()
      XCTAssertTrue(button("Swift").waitForExistence(timeout: 5))
      capture("night-model")
      if french { XCTAssertTrue(button("Swift").isSelected) }
      button(french ? "Celui de chaque bot" : "Swift").tap()
      XCTAssertTrue(searchModel.waitForExistence(timeout: 5))
      button("Apps,").tap()
      let other = app.switches[french ? "Calendar, Studio" : "Calendar, Studio, Personal"].firstMatch
      XCTAssertTrue(other.waitForExistence(timeout: 5))
      capture(french ? "one-space" : "multiple-spaces")
      if french {
        app.switches["Mail, Inbox"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        XCTAssertTrue(searchModel.waitForExistence(timeout: 5))
        XCTAssertFalse(button("Apps,").exists)
      } else {
        back()
      }
      if !french {
        if !button("Show all 4").isHittable { app.swipeUp() }
        button("Show all 4").tap()
        XCTAssertTrue(button("Planning").waitForExistence(timeout: 5))
      }
      if !searchModel.isHittable { app.swipeDown() }
      searchModel.tap()
      XCTAssertTrue(button("Swift").waitForExistence(timeout: 5))
      capture("search-model")
      if french {
        XCTAssertTrue(button("Swift").isSelected)
        button("Celui de chaque bot").tap()
      } else {
        button("Summit").tap()
        XCTAssertTrue(app.staticTexts["Could not save"].waitForExistence(timeout: 5))
        XCTAssertTrue(button("Each bot's own").isSelected)
        button("Swift").tap()
      }
      XCTAssertTrue(preferences.waitForExistence(timeout: 5))
      preferences.tap()
      let note = app.textViews.firstMatch
      XCTAssertTrue(note.waitForExistence(timeout: 5))
      capture("preferences")
      if french {
        XCTAssertTrue((note.value as? String)?.contains("plain language") == true)
        app.buttons[cancel].tap()
      } else {
        note.tap()
        note.typeText("Prefer plain language. ")
        app.buttons["Save"].tap()
        XCTAssertTrue(note.waitForNonExistence(timeout: 5))
        button("Keep summaries").tap()
        button("Open in chat Keep").tap()
        XCTAssertTrue(app.staticTexts["You, Line 190"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.bar.buttons["Home"].isHittable)
        back()
        app.buttons["Settings"].tap()
        if !memories.isHittable { app.swipeUp() }
        memories.tap()
      }
      let add = button(french ? "Ajouter" : "Add")
      if !add.isHittable { app.swipeDown() }
      add.tap()
      let save = app.buttons[french ? "Enregistrer" : "Save"]
      XCTAssertTrue(note.waitForExistence(timeout: 5))
      XCTAssertFalse(save.isEnabled)
      capture("add-memory")
      if french {
        app.buttons[cancel].tap()
      } else {
        note.typeText("I prefer morning meetings.")
        save.tap()
        let added = button("I prefer morning")
        XCTAssertTrue(added.waitForExistence(timeout: 5))
        added.tap()
        XCTAssertTrue(note.waitForExistence(timeout: 5))
        note.tap()
        note.typeText("Weekdays only. ")
        save.tap()
        let revised = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Weekdays only'")).firstMatch
        XCTAssertTrue(revised.waitForExistence(timeout: 5))
        revised.tap()
        XCTAssertTrue(note.waitForExistence(timeout: 5))
        note.tap()
        note.typeText("Usually. ")
        save.tap()
        XCTAssertTrue(app.staticTexts["Could not save"].waitForExistence(timeout: 5))
        button("Delete Weekdays").tap()
        app.alerts.buttons["Delete"].tap()
        XCTAssertTrue(note.waitForNonExistence(timeout: 5))
        XCTAssertTrue(revised.waitForNonExistence(timeout: 5))
      }
      button("Keep summaries").tap()
      XCTAssertTrue(note.waitForExistence(timeout: 5))
      XCTAssertFalse(save.isEnabled)
      note.tap()
      note.typeText("Weekly reports. ")
      capture("correct-memory")
      save.tap()
      let conflict = french
        ? "La mémoire a été modifiée ailleurs. Vos modifications n’ont pas été enregistrées."
        : "Memory changed elsewhere. Your edits weren’t saved."
      XCTAssertTrue(app.staticTexts[conflict].waitForExistence(timeout: 5))
      XCTAssertFalse(save.isEnabled)
      XCTAssertTrue((note.value as? String)?.contains("Weekly reports.") == true)
      capture("memory-conflict")
      button(french ? "Ouvrir dans" : "Open in chat").tap()
      app.alerts.buttons[french ? "Continuer à modifier" : "Keep editing"].tap()
      if french {
        app.buttons[cancel].tap()
      } else {
        let bar = app.navigationBars["Memory"].firstMatch
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(
          forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)))
      }
      app.alerts.buttons[french ? "Abandonner" : "Discard"].tap()
      button("Keep summaries").tap()
      XCTAssertTrue(button(french ? "Supprimer Keep" : "Delete Keep").waitForExistence(timeout: 5))
      capture("detail")
      button(french ? "Supprimer Keep" : "Delete Keep").tap()
      XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 3))
      capture("forget")
      if french {
        app.alerts.buttons["Supprimer"].tap()
        XCTAssertTrue(preferences.waitForExistence(timeout: 5))
        XCTAssertFalse(button("Keep summaries").exists)
      } else {
        app.alerts.buttons[cancel].tap()
        XCTAssertTrue(button("Delete Keep").exists)
        app.buttons[cancel].tap()
      }
      back()
      back()
      XCTAssertTrue(button("Writer").waitForExistence(timeout: 10))
      button("Writer").tap()
      let title = app.navigationBars.buttons.matching(
        NSPredicate(format: "label BEGINSWITH 'Writer'")
      ).firstMatch
      XCTAssertTrue(title.waitForExistence(timeout: 5))
      title.tap()
      XCTAssertTrue(app.buttons[settings].firstMatch.waitForExistence(timeout: 5))
      let write = app.buttons[french ? "Rédigez ses premières instructions" : "Write its first instructions"]
      XCTAssertTrue(write.waitForExistence(timeout: 5))
      capture("creation")
      let close = app.buttons[french ? "Fermer" : "Close"].firstMatch
      button("Weekly digest").tap()
      let facts = button("local/scribe")
      XCTAssertTrue(facts.waitForExistence(timeout: 5))
      capture("folded")
      facts.tap()
      XCTAssertTrue(button("read_file").waitForExistence(timeout: 5))
      capture("unfolded")
      button("read_file").tap()
      XCTAssertTrue(app.staticTexts["notes.md"].waitForExistence(timeout: 5))
      capture("call")
      close.tap()
      XCTAssertTrue(facts.waitForExistence(timeout: 5))
      close.tap()
      let stop = app.buttons[french ? "Arrêter" : "Stop"]
      XCTAssertTrue(stop.waitForExistence(timeout: 5))
      XCTAssertTrue(stop.isHittable)
      button("Review notes").tap()
      let runningFacts = button("local/swift")
      if !french {
        let retry = app.buttons["Try again."]
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
        XCTAssertTrue(app.activityIndicators.firstMatch.waitForNonExistence(timeout: 5))
        retry.tap()
        XCTAssertTrue(runningFacts.waitForExistence(timeout: 5))
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
        retry.tap()
        XCTAssertTrue(retry.waitForNonExistence(timeout: 5))
      }
      XCTAssertTrue(runningFacts.waitForExistence(timeout: 5))
      XCTAssertTrue(app.activityIndicators.firstMatch.waitForNonExistence(timeout: 5))
      XCTAssertFalse(app.staticTexts[french ? "Aucun rapport" : "No report"].exists)
      capture("running")
      close.tap()
      app.buttons["Routines"].firstMatch.tap()
      let digest = button("Weekly digest")
      XCTAssertTrue(digest.waitForExistence(timeout: 5))
      capture("routines")
      digest.tap()
      let schedule = button(french ? "Planifiée" : "On a schedule")
      XCTAssertTrue(schedule.waitForExistence(timeout: 5))
      capture("routine")
      schedule.tap()
      XCTAssertTrue(app.buttons[done].waitForExistence(timeout: 5))
      capture("schedule")
      app.buttons[cancel].tap()
      back()
      app.buttons[french ? "Nouvelle routine" : "New routine"].firstMatch.tap()
      XCTAssertTrue(app.buttons[french ? "Créer" : "Create"].waitForExistence(timeout: 5))
      capture("new-routine")
      back()
      app.buttons[settings].firstMatch.tap()
      XCTAssertTrue(button("Instructions").waitForExistence(timeout: 4))
      capture("settings")
      for field in ["Instructions", "Description"] {
        button(field).tap()
        XCTAssertTrue(app.buttons[done].waitForExistence(timeout: 5))
        capture(field.lowercased())
        app.buttons[cancel].tap()
      }
      button(model).tap()
      XCTAssertTrue(app.navigationBars[model].waitForExistence(timeout: 4))
      capture("model")
      button(model).tap()
      XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 4))
      capture("models")
      back()
      back()
      button(french ? "Voix et réponses" : "Voice and replies").tap()
      XCTAssertTrue(app.switches.firstMatch.waitForExistence(timeout: 4))
      capture("voice")
      button(french ? "Voix," : "Voice,").tap()
      XCTAssertTrue(app.buttons["Breeze"].waitForExistence(timeout: 4))
      capture("voices")
      back()
      back()
      app.buttons[appearance].firstMatch.tap()
      XCTAssertTrue(button("Windsor").waitForExistence(timeout: 4))
      capture("appearance")
      app.buttons[done].tap()
      let computer = button(french ? "Ordinateur" : "Computer")
      if !computer.isHittable { app.swipeUp() }
      computer.tap()
      XCTAssertTrue(button(french ? "Privé" : "Private").waitForExistence(timeout: 4))
      capture("computer")
      back()
      button(french ? "Actions pour" : "Actions for").tap()
      app.buttons[french ? "Partager" : "Share"].tap()
      XCTAssertTrue(app.switches["Editor"].waitForExistence(timeout: 5))
      capture("share")
      app.buttons[done].tap()
      app.buttons[french ? "Connaissances" : "Knowledge"].tap()
      XCTAssertTrue(button("Start each draft").waitForExistence(timeout: 5))
      let removed = button(french ? "Retirés" : "Removed")
      XCTAssertTrue(removed.waitForExistence(timeout: 5))
      let restore = button(french ? "Restaurer Send" : "Restore Send")
      XCTAssertFalse(restore.exists)
      removed.tap()
      XCTAssertTrue(restore.waitForExistence(timeout: 5))
      capture("removed")
      button("Writing style").tap()
      XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 5))
      app.buttons[cancel].tap()
      XCTAssertTrue(restore.waitForExistence(timeout: 5))
      if french {
        restore.tap()
        let restored = button("Send the outline")
        XCTAssertTrue(restored.waitForExistence(timeout: 5))
        XCTAssertFalse(removed.exists)
        restored.tap()
        XCTAssertTrue(button("Supprimer Send").waitForExistence(timeout: 5))
        app.buttons[cancel].tap()
      } else {
        removed.tap()
      }
      capture("knowledge")
      app.swipeUp()
      XCTAssertTrue(button("Summarize").waitForExistence(timeout: 4))
      capture("skills")
      button(french ? "Ajouter une compétence" : "Add skill").tap()
      XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 5))
      XCTAssertTrue(button("Summarize").waitForExistence(timeout: 4))
      capture("library")
      back()
      button("Summarize").tap()
      XCTAssertTrue(app.textViews.firstMatch.waitForExistence(timeout: 4))
      capture("skill")
      app.buttons[french ? "Fermer" : "Close"].tap()
      back()
      back()
      if french {
        XCTAssertTrue(app.buttons[settings].waitForExistence(timeout: 10))
        app.buttons[settings].tap()
        button("Apparence").tap()
        pick("Système")
        button("Langue").tap()
        pick("English")
        signOut(app)
      }
    }
  }
}
